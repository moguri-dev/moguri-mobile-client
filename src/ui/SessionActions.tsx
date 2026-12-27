import { ClientError, sessionTitle, type Session, type Snapshot } from "@moguri-dev/sdk";
import { useCallback, useRef, useState, type ReactNode } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { refusalText } from "../gateway/refusals.ts";
import { Icon, IconButton } from "./Icon.tsx";
import { sessionPlace } from "./model.ts";
import { archiveCommand, attachedCount, deleteCommand, isArchived, lifecycleReview, runningWarning, type LifecycleAction, type LifecycleReview } from "./session-lifecycle.ts";
import { SessionName } from "./SessionName.tsx";
import { Sheet } from "./Sheet.tsx";

/** The open sheet: a session's actions, or the question before one of them. `stopping` is the computer's own warning that work would stop. */
type Step = { kind: "menu"; sessionId: string } | { kind: "confirm"; sessionId: string; action: LifecycleAction; stopping: string | null };
interface Notice { text: string; undo: string[]; error: string | null }

export interface SessionActions {
  /** Opens the actions of one session. */
  open: (session: Pick<Session, "id">) => void;
  /** The open sheet, if any. */
  sheets: ReactNode;
  /** What the last action did, with Undo after archiving. */
  notice: ReactNode;
  dismiss: () => void;
}

const named = (session: Session, attached: number): string => `${sessionTitle(session)}${attached ? ` and its ${attachedCount(attached)}` : ""}`;

/**
 * Archive, restore and delete for one session at a time, as the computer's own dialogs send them (protocol 140). Archiving needs no
 * question unless it stops running work, and can be undone from the notice. Deleting always asks first. `onGone` is told which sessions
 * left the list.
 */
export function useSessionActions({ client, snapshot, onGone }: { client: PhoneClient; snapshot: Snapshot | null; onGone: (sessionIds: string[]) => void }): SessionActions {
  const [step, setStep] = useState<Step | null>(null), [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const review = step && snapshot ? lifecycleReview(snapshot, step.sessionId) : null;
  const close = () => { if (!busy) { setStep(null); setError(null); } };
  const open = useCallback((session: Pick<Session, "id">) => { setError(null); setStep({ kind: "menu", sessionId: session.id }); }, []);
  const dismiss = useCallback(() => setNotice(null), []);

  /** Runs one action. A refusal stays on the open sheet; `refused` may turn it into the next step instead. */
  const attempt = async (action: () => Promise<void>, refused?: (failure: unknown) => Promise<boolean>) => {
    setBusy(true); setError(null);
    try {
      await action();
    } catch (failure) {
      console.error("A session action from the phone failed.", failure);
      if (!(await refused?.(failure))) setError(refusalText(failure));
    } finally {
      setBusy(false);
    }
  };
  /** What the phone showed was old: read again, so the sheet shows what the action would do now. */
  const reread = () => client.refreshNow().catch((failure: unknown) => console.error("Reading the sessions again after a refused action failed.", failure));
  /** Work that started after the phone last read the session: ask again with the computer's warning instead of failing. */
  const askToStop = (current: LifecycleReview, action: LifecycleAction) => async (failure: unknown): Promise<boolean> => {
    await reread();
    if (!(failure instanceof ClientError) || failure.code !== "session_running") return false;
    setStep({ kind: "confirm", sessionId: current.session.id, action, stopping: failure.message });
    return true;
  };

  const archive = (current: LifecycleReview, stops: boolean) => {
    if (!snapshot) return;
    const left = [current.session, ...current.attached].filter((entry) => !isArchived(entry)).map((entry) => entry.id);
    void attempt(async () => {
      await client.command(archiveCommand(snapshot, current, stops));
      setStep(null);
      setNotice({ text: `Archived ${named(current.session, current.attached.length)}.`, undo: left, error: null });
      onGone(left);
    }, askToStop(current, "archive"));
  };
  const restore = (current: LifecycleReview) => void attempt(async () => {
    await client.command({ type: "session.restore", sessionId: current.session.id });
    setStep(null);
    setNotice({ text: `Restored ${sessionTitle(current.session)}.`, undo: [], error: null });
  });
  const remove = (current: LifecycleReview, stops: boolean) => {
    if (!snapshot) return;
    const left = [current.session, ...current.attached].map((entry) => entry.id);
    void attempt(async () => {
      await client.command(deleteCommand(snapshot, current, stops));
      setStep(null);
      setNotice({ text: `Deleted ${named(current.session, current.attached.length)}.`, undo: [], error: null });
      onGone(left);
    }, askToStop(current, "delete"));
  };
  const undo = (archived: Notice) => {
    setBusy(true);
    void (async () => {
      try {
        // The session itself first: its attached sessions were archived with it and come back after it.
        for (const sessionId of archived.undo) await client.command({ type: "session.restore", sessionId });
        setNotice({ text: "Restored.", undo: [], error: null });
      } catch (failure) {
        console.error("Undoing an archive from the phone failed.", failure);
        setNotice({ ...archived, error: refusalText(failure) });
      } finally {
        setBusy(false);
      }
    })();
  };

  let sheets: ReactNode = null;
  if (step && snapshot && review) {
    const { session, attached } = review, name = <p className="path session-named"><SessionName project={sessionPlace(snapshot, session)} title={sessionTitle(session)} /></p>;
    const status = <>{busy && <p className="hint" role="status">Working…</p>}{error && <p className="error" role="alert">{error}</p>}</>;
    if (step.kind === "menu") {
      const stopping = runningWarning(review, "archive");
      sheets = (
        <Sheet label="Session actions" onClose={close}>
          {name}
          <div className="choices">
            {isArchived(session) ? <button type="button" disabled={busy} onClick={() => restore(review)}><Icon name="Up" /> Restore</button>
              : <button type="button" disabled={busy} onClick={() => stopping ? setStep({ kind: "confirm", sessionId: session.id, action: "archive", stopping: null }) : archive(review, false)}><Icon name="Down" /> Archive</button>}
            <button type="button" className="danger" disabled={busy} onClick={() => { setError(null); setStep({ kind: "confirm", sessionId: session.id, action: "delete", stopping: null }); }}><Icon name="Trash" /> Delete</button>
          </div>
          <p className="hint">{isArchived(session) ? "Restoring puts it back in the session list." : "An archived session stays on your computer and can be restored from Archived."}</p>
          {status}
        </Sheet>
      );
    } else {
      const stopping = runningWarning(review, step.action) ?? step.stopping, removing = step.action === "delete", title = removing ? "Delete session" : "Archive session";
      sheets = (
        <Sheet label={title} onClose={close} focus={cancel}>
          {name}
          {stopping && <p className="notice">{stopping}</p>}
          {removing ? <>
            <p>This permanently deletes the conversation, its saved draft, queued prompts, session content, every artifact it saved (notes, plans and kept answers) and every candidate or generation proposal that came from it. Artifacts made without a chat, applied code, worktrees and pull requests on GitHub stay.</p>
            {attached.length > 0 && <p>Its {attachedCount(attached.length)}, such as side chats, {attached.length === 1 ? "is" : "are"} deleted with it.</p>}
            <p><strong>This cannot be undone.</strong> If the project's cleanup script fails, nothing is deleted.</p>
          </> : <p>The conversation is archived{attached.length > 0 ? ` with its ${attachedCount(attached.length)}` : ""}. Saved drafts and held prompts remain, and you can restore it from Archived.</p>}
          {status}
          <div className="actions">
            <button ref={cancel} type="button" disabled={busy} onClick={close}>{removing ? "Cancel deletion" : "Cancel"}</button>
            <button type="button" className="danger" disabled={busy} onClick={() => removing ? remove(review, stopping !== null) : archive(review, stopping !== null)}>
              {stopping ? `Stop work and ${step.action}` : title}</button>
          </div>
        </Sheet>
      );
    }
  }
  return {
    open, dismiss, sheets,
    notice: notice && (
      <div className="toast">
        <p role="status">{notice.text}</p>
        {notice.error && <p className="error" role="alert">{notice.error}</p>}
        {notice.undo.length > 0 && <button type="button" disabled={busy} onClick={() => undo(notice)}>Undo</button>}
        <IconButton icon="Close" label="Dismiss" className="link" onClick={dismiss} />
      </div>
    ),
  };
}
