import { EXTERNAL_LIMITS, EXTERNAL_UNMETERED_NOTICE, externalActionContext, externalApprovalStatusLabel, externalKindLabel, externalSessionActions, externalSessionsEnabled, externalSessionTitle,
  externalStatusLine, waitingExternalApprovals, type ExternalActionAvailability, type ExternalActivity, type ExternalApproval, type ExternalSession, type Snapshot } from "@moguri-dev/sdk";
import { useState } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { useAction, useRead, useWhile } from "./hooks.ts";
import { Icon, IconButton } from "./Icon.tsx";
import { PaneStatus } from "./panes/PaneStatus.tsx";
import { Tabs } from "./Tabs.tsx";

const LIVE_MS = 5000;
const time = (value: string) => new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const folder = (session: Pick<ExternalSession, "cwd">) => session.cwd.split(/[\\/]/).filter(Boolean).slice(-2).join("/");
/** The folder and the session's name. A session without a name is titled by its folder, which is then not said twice. */
function Heading({ session }: { session: ExternalSession }) {
  const title = externalSessionTitle(session), named = !folder(session).endsWith(title);
  return <><span className="project">{folder(session)}</span>{named ? ` ${title}` : session.shortId ? ` ${session.shortId}` : ""}</>;
}

/** Whether the home screen has anything to show about Claude Code sessions started outside Moguri. */
export const hasExternal = (snapshot: Pick<Snapshot, "external" | "settings">): boolean => externalSessionsEnabled(snapshot.settings.values) || (snapshot.external?.sessions.length ?? 0) > 0;
/** Sessions that still run somewhere, as the computer sorts them: the ones that wait for the user first. */
const listed = (snapshot: Pick<Snapshot, "external">): ExternalSession[] => snapshot.external?.sessions ?? [];

/** Claude Code sessions the computer watches but does not own, with the ones that need an answer on top. */
export function ExternalList({ snapshot, onOpen }: { snapshot: Snapshot; onOpen: (externalSessionId: string) => void }) {
  const sessions = listed(snapshot), { external } = snapshot;
  return (
    <section aria-label="External sessions">
      <p className="hint">Claude Code sessions started outside Moguri. Moguri watches them but does not own them: no budget, cap or Moguri approval rule applies to them.</p>
      {!externalSessionsEnabled(snapshot.settings.values) && <p className="notice" role="status">External sessions are turned off on your computer, so this list no longer changes.</p>}
      {external?.watch && external.watch.status !== "ok" && <p className="notice" role="status">Your computer cannot list Claude Code sessions right now{external.watch.diagnostic ? `: ${external.watch.diagnostic}` : "."}</p>}
      {external && !external.hooks?.installed && <p className="hint">Moguri's hook is not installed in Claude Code, so sessions can be watched but not answered or noted. Install it in Moguri on your computer.</p>}
      {!sessions.length && <p className="empty">No Claude Code session is running outside Moguri.</p>}
      <ul className="list" aria-label="External sessions">
        {sessions.map((session) => {
          const waiting = waitingExternalApprovals(snapshot, session.id).length;
          return (
            <li key={session.id}>
              <button className="row external-row" onClick={() => onOpen(session.id)}>
                <span className={`dot ${session.state === "waiting" ? "attention" : session.state === "working" ? "running" : "idle"}`} aria-hidden="true" />
                <span className="title"><Heading session={session} /></span>
                <span className={session.state === "waiting" || waiting ? "status attention" : "status"}>{waiting ? `${waiting} to answer` : externalStatusLine(session)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The permission requests of external sessions that wait for an answer, for the Inbox. */
export function ExternalRequests({ snapshot, onOpen }: { snapshot: Snapshot; onOpen: (externalSessionId: string) => void }) {
  const waiting = waitingExternalApprovals(snapshot);
  if (!waiting.length) return null;
  return (
    <ul className="list" aria-label="External permission requests">
      {waiting.map((approval) => {
        const session = listed(snapshot).find((entry) => entry.id === approval.externalSessionId);
        return (
          <li key={approval.id} className="unread">
            <button className="row" onClick={() => onOpen(approval.externalSessionId)}>
              <span className="badge">Claude Code</span>
              <span className="title">{session ? externalSessionTitle(session) : "External session"}: allow {approval.tool}?</span>
              <time dateTime={approval.requestedAt}>{time(approval.requestedAt)}</time>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

type View = "activity" | "transcript";
type Mode = "note" | "prompt";

/** One external session: what it does, the permission it asks for, and the notes, prompt and stop a phone may send it. Taking it over stays on the computer. */
export function ExternalScreen({ client, snapshot, session, onBack }: { client: PhoneClient; snapshot: Snapshot; session: ExternalSession; onBack: () => void }) {
  const [view, setView] = useState<View>("activity"), stop = useAction();
  // The listener's state is not in the snapshot; without it an installed hook counts as reachable and the computer still refuses with the reason.
  const status = useRead("external-status", (signal) => client.query({ type: "external.status" }, signal));
  const actions = externalSessionActions(session, externalActionContext(snapshot, { phone: true, ...(status.value ? { status: status.value.status } : {}) }));
  const approvals = (snapshot.external?.approvals ?? []).filter((approval) => approval.externalSessionId === session.id);
  const sent = (snapshot.external?.actions ?? []).filter((action) => action.externalSessionId === session.id);
  return (
    <main className="session external">
      <div className="top">
        <header className="bar">
          <IconButton icon="Back" label="Back to list" className="link" onClick={onBack} />
          <div className="heading">
            <h1><Heading session={session} /></h1>
            <p className="status">{externalStatusLine(session)}</p>
          </div>
          {actions.stop.available && <IconButton icon="Stop" label="Stop" className="danger" disabled={stop.busy} onClick={() => void stop.run(() => client.command({ type: "external.stop", id: session.id }))} />}
        </header>
        {stop.error && <p className="error" role="alert">{stop.error}</p>}
        <Tabs label="External session views" selected={view} onSelect={setView} tabs={[{ id: "activity", label: <><Icon name="Agent" /> Activity</> }, { id: "transcript", label: <><Icon name="Comment" /> Transcript</> }]} />
      </div>
      <p className="hint">{externalKindLabel(session)} in <span className="path">{session.cwd}</span>. {EXTERNAL_UNMETERED_NOTICE}</p>
      {session.adoptedSessionId && <p className="hint">This session was taken over into a Moguri chat on your computer. That chat is a copy; this session is unchanged.</p>}
      {view === "activity" ? <Activity client={client} session={session} /> : <Transcript client={client} session={session} available={actions.transcript} />}
      {approvals.filter((approval) => approval.status === "waiting").map((approval) => <Request key={approval.id} client={client} approval={approval} available={actions.respond} />)}
      {approvals.some((approval) => approval.status !== "waiting") && <ul className="list closed" aria-label="Answered requests">
        {approvals.filter((approval) => approval.status !== "waiting").slice(0, 5).map((approval) => <li key={approval.id} className="meta">{approval.tool}: {externalApprovalStatusLabel(approval)}</li>)}
      </ul>}
      {sent.length > 0 && <ul className="list closed" aria-label="Sent to this session">
        {sent.slice(0, 5).map((action) => <li key={action.id} className="meta">{action.kind === "stop" ? "Stop" : "Prompt"} at {time(action.startedAt)}: {action.status === "started" ? "sending" :
          action.status === "unconfirmed" ? `outcome unknown${action.diagnostic ? ` (${action.diagnostic})` : ""}` : action.exitCode === 0 ? action.copied ? "sent; Claude Code continued in a copy" : "sent" : `failed${action.diagnostic ? ` (${action.diagnostic})` : ""}`}</li>)}
      </ul>}
      <Notes client={client} session={session} />
      <div className="chat-dock"><Steer client={client} session={session} note={actions.note} prompt={actions.prompt} /></div>
    </main>
  );
}

/** One waiting permission request. The answer goes to that one tool call; no rule is saved and nothing else is allowed by it. */
function Request({ client, approval, available }: { client: PhoneClient; approval: ExternalApproval; available: ExternalActionAvailability }) {
  const { busy, error, run } = useAction();
  const respond = (allow: boolean) => void run(() => client.command({ type: "external.approval.respond", requestId: approval.id, allow }));
  return (
    <section className="card attention" aria-label="Permission request">
      <h2>Allow {approval.tool}?</h2>
      {approval.preview && <pre>{approval.preview}</pre>}
      <div className="actions">
        <button type="button" className="primary" disabled={busy || !available.available} onClick={() => respond(true)}>Allow once</button>
        <button type="button" disabled={busy || !available.available} onClick={() => respond(false)}>Deny</button>
      </div>
      <p className="hint">{available.reason ?? `Claude Code waits for Moguri until ${time(approval.expiresAt)}, then asks in its own terminal. This answers this one call only.`}</p>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

const KINDS: Record<ExternalActivity["kind"], string> = { session_start: "Started", prompt: "Prompt", tool: "Tool", permission: "Permission asked", notification: "Notice", stop: "Stopped to wait", session_end: "Ended" };
/** What the session did lately, as the short summaries the computer keeps. It never holds a full prompt, argument or result. */
function Activity({ client, session }: { client: PhoneClient; session: ExternalSession }) {
  const read = useRead(`${session.id}:external-activity`, (signal) => client.query({ type: "external.activity", id: session.id, limit: 50 }, signal));
  useWhile(session.state === "working" || session.state === "waiting", LIVE_MS, read.reload);
  const entries = read.value?.activity ?? [];
  return (
    <section aria-label="Activity">
      <PaneStatus read={read} loading="Reading the activity…" />
      {read.value && !entries.length && <p className="empty">{session.source.hooked ? "Nothing was recorded yet." : "Activity shows once Moguri's hook is installed in Claude Code and the session does something."}</p>}
      <ol className="list activity">
        {entries.map((entry) => (
          <li key={entry.id} className={entry.outcome === "failed" ? "failed" : undefined}>
            <time dateTime={entry.at}>{time(entry.at)}</time> <strong>{entry.kind === "tool" && entry.tool ? entry.tool : KINDS[entry.kind]}</strong>{entry.outcome === "failed" && <span className="badge" data-tone="closed">Failed</span>}
            {entry.preview && <span className="preview"> {entry.preview}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The end of Claude Code's own transcript, read from the computer when asked for and never kept. */
function Transcript({ client, session, available }: { client: PhoneClient; session: ExternalSession; available: ExternalActionAvailability }) {
  const read = useRead(`${session.id}:external-transcript`, available.available ? (signal) => client.query({ type: "external.transcript", id: session.id, limit: 60 }, signal) : null);
  return (
    <section aria-label="Transcript">
      {!available.available && <p className="hint">{available.reason}</p>}
      <PaneStatus read={read} loading="Reading the transcript…" />
      {read.value && <div className="pane-bar"><span className="meta">{read.value.truncated ? "The latest part of the transcript." : "The whole transcript."}</span><IconButton icon="Refresh" label="Refresh" className="link" onClick={read.reload} /></div>}
      {/* Plain text on purpose: this is another program's file, shown as it is. */}
      <ol className="messages" aria-label="Transcript entries">
        {read.value?.entries.map((entry, index) => <li key={index} className={`message ${entry.role}`}><p className="transcript-text">{entry.text}</p></li>)}
      </ol>
      {read.value && !read.value.entries.length && <p className="empty">The transcript has no messages yet.</p>}
    </section>
  );
}

/** Notes that wait for Claude Code to read them at its next stop or prompt. A waiting note can be taken back. */
function Notes({ client, session }: { client: PhoneClient; session: ExternalSession }) {
  const { busy, error, run } = useAction();
  if (!session.notes.length) return null;
  return (
    <section className="waiting-notes" aria-label="Waiting notes">
      <h2>Waiting notes</h2>
      <ul className="list">
        {session.notes.map((note) => (
          <li key={note.id} className="waiting-note"><p>{note.text}</p>
            <IconButton icon="Trash" label="Withdraw the note" className="link" disabled={busy} onClick={() => void run(() => client.command({ type: "external.note.withdraw", noteId: note.id }))} /></li>
        ))}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

/** A note for any session with the hook, or a prompt that continues a background session. What cannot be sent says why. */
function Steer({ client, session, note, prompt }: { client: PhoneClient; session: ExternalSession; note: ExternalActionAvailability; prompt: ExternalActionAvailability }) {
  const [mode, setMode] = useState<Mode>(prompt.available && !note.available ? "prompt" : "note"), [text, setText] = useState(""), { busy, error, run } = useAction();
  const chosen = mode === "note" ? note : prompt, limit = mode === "note" ? EXTERNAL_LIMITS.noteBytes : EXTERNAL_LIMITS.promptBytes;
  const tooLong = new Blob([text]).size > limit;
  const send = () => void run(() => client.command(mode === "note" ? { type: "external.note.queue", id: session.id, text: text.trim() } : { type: "external.prompt.send", id: session.id, text: text.trim() }))
    .then((sent) => { if (sent) setText(""); });
  return (
    <section className="composer" aria-label="Steer this session">
      <Tabs className="tabs inner" label="What to send" selected={mode} onSelect={setMode} tabs={[{ id: "note", label: "Note" }, { id: "prompt", label: "Prompt" }]} />
      <p className="hint">{chosen.reason ?? (mode === "note" ? "Claude Code reads a note when it next stops or takes a prompt." : "Continues this background session with a new prompt. It is sent once and never repeated.")}</p>
      <textarea aria-label={mode === "note" ? "Note" : "Prompt"} placeholder={mode === "note" ? "Note for Claude Code" : "Prompt for Claude Code"} rows={2} value={text} disabled={!chosen.available} onChange={(event) => setText(event.target.value)} />
      <div className="actions"><IconButton icon="Send" label={mode === "note" ? "Queue the note" : "Send the prompt"} className="primary" disabled={busy || !chosen.available || !text.trim() || tooLong} onClick={send} /></div>
      {tooLong && <p className="error" role="alert">That is longer than {Math.round(limit / 1024)} KiB. Shorten it.</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
