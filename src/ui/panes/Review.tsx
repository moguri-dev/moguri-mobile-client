import { activeReviewRun, ClientError, REVIEW_LIMITS, reviewOutdated, sessionTitle, type ReviewDiffResponse, type ReviewNote, type ReviewPreview, type ReviewPullRequestDiffResponse, type ReviewRun, type ReviewSeverity, type ReviewTargetKind, type Session, type Snapshot } from "@moguri-dev/sdk";
import { useMemo, useRef, useState, type ReactNode } from "react";
import type { PhoneClient } from "../../gateway/client.ts";
import { refusalText } from "../../gateway/refusals.ts";
import { useAction, useRead } from "../hooks.ts";
import { Icon, IconButton } from "../Icon.tsx";
import { isBusy, modelName } from "../model.ts";
import { Sheet } from "../Sheet.tsx";
import { DiffFile, FilePath } from "./Diff.tsx";
import { splitDiff, type DiffRow } from "./diff.ts";
import { relativeTime } from "./github-text.ts";
import { PaneStatus } from "./PaneStatus.tsx";
import { count, kib, noteAuthor, noteLocation, noteState, ownerKey, previewFacts, previewNotes, REQUIREMENTS, reviewNotes, reviewRuns, runGaps, runLine, sendable, SEVERITIES, shortSha, usd, type ReviewOwner } from "./review.ts";

/**
 * Review notes on the session's change and the review agent. Notes reach the session's agent only when sent, as one prompt. A review
 * is one metered model request that never sees the chat, so it starts only after the question that shows what is sent and what it costs.
 * Editing or removing a note, notes from a pull request and the reviewer's model stay on the computer.
 * `PullRequestReview` shows the same parts for a pull request without a chat.
 */
export function Review({ client, session, snapshot }: { client: PhoneClient; session: Session; snapshot: Snapshot }) {
  const owner = { sessionId: session.id }, notes = reviewNotes(snapshot, owner), runs = reviewRuns(snapshot, owner);
  // The computer puts open notes back on their lines when they are read, and reports the result through the snapshot.
  const anchored = useRead(`${session.id}:review-notes`, (signal) => client.query({ type: "review.notes", sessionId: session.id }, signal));
  const [asking, setAsking] = useState<ReviewTargetKind | null>(null);
  return (
    <section className="review" aria-label="Review">
      <ReviewRuns client={client} runs={runs} snapshot={snapshot} empty="No review of this session yet.">
        <button type="button" className="primary" onClick={() => setAsking("local")}><Icon name="Review" /> Review this change</button>
        {session.prUrl && <button type="button" onClick={() => setAsking("pull-request")}><Icon name="PR" /> Review the pull request</button>}
      </ReviewRuns>
      <PaneStatus read={anchored} loading="Reading the review notes…" />
      <Notes client={client} owner={owner} snapshot={snapshot} notes={notes} chats={takesPrompts(session) ? [session] : []} unsent="This session takes no prompts, so its notes cannot be sent."
        empty="No review notes. Tap a line number in the change below to write one, or run a review." />
      <ReviewDiff client={client} owner={owner} version={session.workspaceId} notes={notes} writable />
      {asking && <StartReview client={client} owner={owner} snapshot={snapshot} target={asking} onClose={() => setAsking(null)} />}
    </section>
  );
}
export const takesPrompts = (session: Session): boolean => !session.readOnly && session.status !== "archived";

/** The review agent's runs. `children` are the buttons that ask for a new one; they give way to Stop while a review runs. */
export function ReviewRuns({ client, snapshot, runs, empty, headSha = null, children }: {
  client: PhoneClient; snapshot: Snapshot; runs: ReviewRun[]; empty: string; /** The pull request's current commit, when these are its own reviews. */ headSha?: string | null; children: ReactNode;
}) {
  const { busy, error, run: act } = useAction(), last = runs.find(activeReviewRun) ?? runs[0], earlier = runs.filter((run) => run !== last), gaps = last && runGaps(last);
  return (
    <section className="card" aria-label="Review agent">
      <h2>Review agent</h2>
      {last ? <>
        <p role="status"><strong>{runLine(last)}</strong> <span className="meta">by {modelName(snapshot, last.modelId)}{last.usage ? `, ${usd(last.usage.estimatedUsd)}` : ""}</span></p>
        {last.error && <p className="error">{last.error}</p>}
        {last.target.kind === "pull-request" && reviewOutdated(last, headSha) && <p className="hint">This review read commit {shortSha(last.target.headSha)}. The pull request is on another commit now.</p>}
        {last.result && <>
          <p>{last.result.summary}</p>
          {last.result.requirements.length > 0 && <ul className="requirements" aria-label="Requirements">{last.result.requirements.map((requirement, index) => (
            <li key={index}><span className="badge" data-tone={requirement.status === "met" ? "open" : requirement.status === "missing" ? "closed" : undefined}>{REQUIREMENTS[requirement.status]}</span> {requirement.text}
              {requirement.evidence && <small> {requirement.evidence}</small>}</li>
          ))}</ul>}
        </>}
        {gaps && <p className="hint">{gaps}</p>}
        {earlier.length > 0 && <details className="fold"><summary>Earlier reviews <span className="badge">{earlier.length}</span></summary>
          <ul className="links" aria-label="Earlier reviews">{earlier.map((run) => <li key={run.id}>{runLine(run)} <span className="meta">by {modelName(snapshot, run.modelId)}, {relativeTime(run.startedAt)}</span></li>)}</ul></details>}
      </> : <p className="hint">{empty}</p>}
      <p className="hint">The reviewer sees only the change, its files, the work item and the repository's rules, never the chat. Its findings become notes below; they are advice, not an approval.</p>
      <div className="actions">
        {last && activeReviewRun(last) ? <IconButton icon="Stop" label="Stop the review" className="danger" disabled={busy} onClick={() => void act(() => client.command({ type: "review.run.stop", runId: last.id }))} /> : children}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

type AnyDiff = ReviewDiffResponse | ReviewPullRequestDiffResponse;
const readDiff = (client: PhoneClient, owner: ReviewOwner, paths: string[] | null, signal: AbortSignal): Promise<AnyDiff> => {
  const picked = paths ? { paths } : {};
  return "sessionId" in owner ? client.query({ type: "session.review_diff", ...owner, ...picked }, signal) : client.query({ type: "review.diff", ...owner, ...picked }, signal);
};
/** What a start names besides its digest: the chat's change, or the pull request at the commit that was shown. */
function startSubject(owner: ReviewOwner, target: ReviewTargetKind, shown: ReviewPreview) {
  if ("sessionId" in owner) return { ...owner, target };
  if (shown.target.kind !== "pull-request") throw new Error("Moguri previewed something other than this pull request. No review was started.");
  return { ...owner, expectedHeadSha: shown.target.headSha };
}

/** The question before a review: what is sent, to which model, and what it is estimated to cost. Nothing is called until Start. */
export function StartReview({ client, owner, snapshot, target, onClose, onMoved }: {
  client: PhoneClient; owner: ReviewOwner; snapshot: Snapshot; target: ReviewTargetKind; onClose: () => void; /** The pull request got new commits since the preview. */ onMoved?: () => void;
}) {
  const chat = "sessionId" in owner, [paths, setPaths] = useState<string[] | null>(null), [round, setRound] = useState(0), [moves, setMoves] = useState(0), cancel = useRef<HTMLButtonElement>(null);
  const preview = useRead(`${ownerKey(owner)}:review-preview:${target}:${paths?.join("\n") ?? ""}:${round}`,
    (signal) => client.query({ type: "review.run.preview", ...("sessionId" in owner ? { ...owner, target } : owner), ...(paths ? { paths } : {}) }, signal));
  // A change over the size bound is refused until files are picked, so the files and their sizes are read for the choice. The preview of
  // a pull request does not name its files, so they are read for that too.
  const files = useRead(`${ownerKey(owner)}:review-files:${moves}`, chat ? target === "local" && preview.error ? (signal) => readDiff(client, owner, null, signal) : null : (signal) => readDiff(client, owner, null, signal));
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const start = (shown: ReviewPreview) => {
    setBusy(true); setError(null);
    Promise.resolve().then(() => client.command({ type: "review.run.start", ...startSubject(owner, target, shown), expectedDigest: shown.inputDigest, confirmCost: true, ...(paths ? { paths } : {}) })).then(onClose, (failure: unknown) => {
      console.error("Starting a review from the phone failed.", failure);
      setError(refusalText(failure));
      const code = failure instanceof ClientError ? failure.code : null, moved = code === "review_head_moved";
      // What was shown is no longer what would be sent: show the new size and cost before asking again.
      if (moved || code === "review_input_changed") setRound((value) => value + 1);
      // The picked files may not be part of the new commits.
      if (moved) { setPaths(null); setMoves((value) => value + 1); onMoved?.(); }
    }).finally(() => setBusy(false));
  };
  const shown = preview.value, blocked = shown?.missing.includes("model") ?? false, changed = chat ? null : files.value?.files ?? null;
  const facts: [string, string][] = shown ? previewFacts(shown, (id) => modelName(snapshot, id)) : [];
  if (changed) facts.splice(1, 0, ["Files", paths ? `${paths.length} of ${count(changed.length, "changed file")}` : count(changed.length, "changed file")]);
  return (
    <Sheet label="Start a review" onClose={() => { if (!busy) onClose(); }} focus={cancel}>
      <PaneStatus read={preview} loading="Reading what a review would send…" />
      {!chat && files.error !== preview.error && <PaneStatus read={files} loading="Reading the changed files…" />}
      {files.value?.overLimit && <PickFiles key={moves} diff={files.value} chosen={paths ?? []} onChoose={setPaths} />}
      {shown && <>
        <dl className="facts" aria-label="Review to start">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
        {changed && <details className="fold"><summary>Files in this review</summary>
          <ul className="links" aria-label="Files in this review">{changed.filter((file) => !paths || paths.includes(file.path)).map((file) => <li key={file.path}><FilePath path={file.path} /> <span className="badge">{kib(file.bytes)}</span></li>)}</ul></details>}
        {previewNotes(shown, paths).map((note) => <p key={note} className="hint">{note}</p>)}
        {blocked ? <p className="notice" role="status">The review agent has no model yet. Choose one in Moguri on your computer, under Settings. A phone never picks it.</p>
          : <p>{shown.requests === 1 ? "This is one metered request" : `These are ${shown.requests} metered requests`} to that model, counted against {chat ? "this session's budget" : "your profile's budget, not a chat's"}. The cost is an estimate.</p>}
      </>}
      {busy && <p className="hint" role="status">Starting…</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button ref={cancel} type="button" disabled={busy} onClick={onClose}>Cancel</button>
        {shown && !blocked && <button type="button" className="primary" disabled={busy || preview.loading} onClick={() => start(shown)}>Start review ({usd(shown.estimatedUsd)})</button>}
      </div>
    </Sheet>
  );
}

/** Files are read again only for the finished choice, not for every tap. */
function PickFiles({ diff, chosen, onChoose }: { diff: AnyDiff; chosen: readonly string[]; onChoose: (paths: string[]) => void }) {
  const [picked, setPicked] = useState(chosen), bytes = diff.files.reduce((total, file) => picked.includes(file.path) ? total + file.bytes : total, 0), over = bytes > REVIEW_LIMITS.diffBytes;
  const same = picked.length === chosen.length && picked.every((path) => chosen.includes(path));
  return (
    <fieldset>
      <legend>This change is too large to review whole. Pick the files to review.</legend>
      {diff.files.map((file) => (
        <label key={file.path} className="choice"><input type="checkbox" checked={picked.includes(file.path)} disabled={file.binary}
          onChange={(event) => setPicked(event.target.checked ? [...picked, file.path] : picked.filter((path) => path !== file.path))} />
          <FilePath path={file.path} /><span className="badge">{kib(file.bytes)}</span></label>
      ))}
      <p className="hint" role="status">{kib(bytes)} of at most {kib(REVIEW_LIMITS.diffBytes)} picked.{over ? " Pick fewer files." : ""}</p>
      <button type="button" disabled={!picked.length || over || same} onClick={() => onChoose([...picked])}>Use {count(picked.length, "file")}</button>
    </fieldset>
  );
}

/** The notes and where they can go: `chats` are the sessions that may receive them, `unsent` says why there is none. */
export function Notes({ client, owner, snapshot, notes, chats, unsent, empty }: {
  client: PhoneClient; owner: ReviewOwner; snapshot: Snapshot; notes: ReviewNote[]; chats: Session[]; unsent: string | null; empty: string;
}) {
  const [picked, setPicked] = useState<readonly string[] | null>(null), [chatId, setChatId] = useState<string | null>(null), send = useAction(), resolve = useAction();
  const open = notes.filter(sendable), chosen = (picked ?? open.slice(0, REVIEW_LIMITS.sendNotes).map((note) => note.id)).filter((id) => open.some((note) => note.id === id));
  const toggle = (id: string) => setPicked(chosen.includes(id) ? chosen.filter((entry) => entry !== id) : [...chosen, id]);
  const chat = chats.find((entry) => entry.id === chatId) ?? chats[0], own = "sessionId" in owner, tooMany = chosen.length > REVIEW_LIMITS.sendNotes;
  const deliver = (to: Session, delivery: "queue" | "steer") => void send.run(async () => {
    await client.command({ type: "review.notes.send", ...owner, sessionId: to.id, noteIds: chosen, delivery, expectedRevision: to.queueRevision });
    setPicked(null);
  });
  const settle = (note: ReviewNote, resolved: boolean) => void resolve.run(() => client.command({ type: "review.note.resolve", ...owner, noteId: note.id, resolved }));
  const receiver = (note: ReviewNote) => { const to = note.sentSessionId && snapshot.sessions.find((entry) => entry.id === note.sentSessionId); return to ? `, sent to ${sessionTitle(to)}` : ""; };
  return (
    <section aria-label="Review notes">
      <h2>Notes</h2>
      {!notes.length && <p className="empty">{empty}</p>}
      <ul className="list notes">
        {notes.map((note) => (
          <li key={note.id} className="card note" data-state={note.state}>
            <p className="meta">
              {sendable(note) && <input type="checkbox" aria-label={`Send the note on ${noteLocation(note)}`} checked={chosen.includes(note.id)} onChange={() => toggle(note.id)} />}
              <strong className="path">{noteLocation(note)}</strong>
              {note.severity && <span className="badge" data-tone={note.severity === "blocker" ? "closed" : undefined}>{SEVERITIES[note.severity]}</span>}
              <span className="badge">{noteState(note)}</span>
            </p>
            {note.anchor.text.length > 0 && <pre className="quote">{note.anchor.text.slice(0, 6).join("\n")}</pre>}
            {/* Plain text on purpose: a note built from a pull request holds what someone else wrote. */}
            <p className="note-body">{note.body}</p>
            {note.requirement && <p className="hint">Requirement: {note.requirement}</p>}
            <div className="actions"><span className="meta">{noteAuthor(note)}{receiver(note)}</span>
              {note.state === "resolved" ? <button type="button" className="link" disabled={resolve.busy} onClick={() => settle(note, false)}>Reopen</button>
                : <IconButton icon="Check" label={`Resolve the note on ${noteLocation(note)}`} className="link" disabled={resolve.busy} onClick={() => settle(note, true)} />}
            </div>
          </li>
        ))}
      </ul>
      {resolve.error && <p className="error" role="alert">{resolve.error}</p>}
      {open.length > 0 && !own && chats.length > 1 && <label>Send to
        <select aria-label="Send to" value={chat?.id} disabled={send.busy} onChange={(event) => setChatId(event.target.value)}>{chats.map((entry) => <option key={entry.id} value={entry.id}>{sessionTitle(entry)}</option>)}</select></label>}
      {open.length > 0 && chat && <div className="actions">
        {isBusy(chat) ? <>
          <button type="button" className="primary" disabled={send.busy || !chosen.length || tooMany} onClick={() => deliver(chat, "steer")}>Steer with {count(chosen.length, "note")}</button>
          <button type="button" disabled={send.busy || !chosen.length || tooMany} onClick={() => deliver(chat, "queue")}>Queue</button>
        </> : <button type="button" className="primary" disabled={send.busy || !chosen.length || tooMany} onClick={() => deliver(chat, "queue")}><Icon name="Send" /> Send {count(chosen.length, "note")} to the agent</button>}
      </div>}
      {open.length > 0 && (chat ? <p className="hint">{own ? "" : `They go to the chat "${sessionTitle(chat)}". `}The agent sees a note only after you send it. The picked notes go as one prompt{open.length > REVIEW_LIMITS.sendNotes ? `, at most ${REVIEW_LIMITS.sendNotes} at a time` : ""}.</p> : unsent && <p className="hint">{unsent}</p>)}
      {send.error && <p className="error" role="alert">{send.error}</p>}
    </section>
  );
}

interface Draft { path: string; side: "old" | "new"; line: number; text: string }

/** The change the notes are on, read again when its `version` changes. While it is `writable` a line number starts a note on that line. */
export function ReviewDiff({ client, owner, version, notes, writable = false }: { client: PhoneClient; owner: ReviewOwner; version: string | null; notes: ReviewNote[]; writable?: boolean }) {
  const [paths, setPaths] = useState<string[] | null>(null), [draft, setDraft] = useState<Draft | null>(null);
  const read = useRead(`${ownerKey(owner)}:${version}:review-diff:${paths?.join("\n") ?? ""}`, (signal) => readDiff(client, owner, paths, signal)), diff = read.value;
  const files = useMemo(() => splitDiff(diff?.diff ?? ""), [diff?.diff]), base = diff?.type === "session.review_diff" ? ` against ${diff.baseRef}` : "";
  const unseen = new Set(diff?.type === "review.diff" ? diff.files.filter((file) => file.binary).map((file) => file.path) : []);
  const noted = (path: string) => notes.filter((note) => note.path === path && note.state !== "resolved").length;
  const comment = (path: string) => (row: DiffRow) => {
    const side = row.kind === "remove" ? "old" : "new", line = side === "old" ? row.oldLine : row.newLine;
    if (line !== undefined) setDraft({ path, side, line, text: row.text });
  };
  return (
    <section aria-label="Change to review">
      <div className="pane-bar"><h2>Change{base}</h2><IconButton icon="Refresh" label="Refresh" className="link" onClick={read.reload} /></div>
      <PaneStatus read={read} loading="Reading the change…" />
      {diff?.overLimit && <PickFiles diff={diff} chosen={paths ?? []} onChoose={setPaths} />}
      {diff && !diff.overLimit && !diff.files.length && <p className="empty">No change{base}.</p>}
      {paths && !diff?.overLimit && <button type="button" className="link" onClick={() => setPaths(null)}>Pick other files</button>}
      {files.map((file) => <DiffFile key={file.path} {...file} note={unseen.has(file.path) ? "GitHub shows no text change for this file." : file.note} open={files.length <= 3} {...(writable ? { comment: comment(file.path) } : {})}>
        {noted(file.path) > 0 && <p className="hint">{count(noted(file.path), "note")} on this file.</p>}
      </DiffFile>)}
      {draft && diff?.type === "session.review_diff" && "sessionId" in owner && <AddNote client={client} sessionId={owner.sessionId} target={diff.target} draft={draft} onClose={() => setDraft(null)} />}
    </section>
  );
}

function AddNote({ client, sessionId, target, draft, onClose }: { client: PhoneClient; sessionId: string; target: ReviewDiffResponse["target"]; draft: Draft; onClose: () => void }) {
  const [body, setBody] = useState(""), [severity, setSeverity] = useState<ReviewSeverity | "">(""), { busy, error, run } = useAction(), field = useRef<HTMLTextAreaElement>(null);
  const add = () => void run(() => client.command({ type: "review.note.add", sessionId, target, path: draft.path, side: draft.side, line: draft.line, endLine: draft.line, body: body.trim(),
    ...(severity ? { severity } : {}) })).then((added) => { if (added) onClose(); });
  return (
    <Sheet label="Add a review note" onClose={() => { if (!busy) onClose(); }} focus={field}>
      <p className="path"><FilePath path={draft.path} /> {draft.side === "old" ? "removed line" : "line"} {draft.line}</p>
      <pre className="quote">{draft.text || " "}</pre>
      <textarea ref={field} aria-label="Note" placeholder="What should change here?" rows={4} maxLength={8000} value={body} onChange={(event) => setBody(event.target.value)} />
      <label>Severity
        <select aria-label="Severity" value={severity} onChange={(event) => setSeverity(event.target.value as ReviewSeverity | "")}>
          <option value="">Not set</option>
          {(Object.keys(SEVERITIES) as ReviewSeverity[]).map((value) => <option key={value} value={value}>{SEVERITIES[value]}</option>)}
        </select>
      </label>
      <p className="hint">The agent sees the note only after you send it from the notes list.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button type="button" className="primary" disabled={busy || !body.trim()} onClick={add}>Add note</button></div>
    </Sheet>
  );
}
