import { ClientError, type ReviewDiffResponse, type ReviewNote, type ReviewPreview, type ReviewRun, type ReviewSeverity, type ReviewTargetKind, type Session, type Snapshot } from "@moguri-dev/sdk";
import { useMemo, useRef, useState } from "react";
import type { PhoneClient } from "../../gateway/client.ts";
import { refusalText } from "../../gateway/refusals.ts";
import { useAction, useRead } from "../hooks.ts";
import { Icon, IconButton } from "../Icon.tsx";
import { isBusy, modelName } from "../model.ts";
import { Sheet } from "../Sheet.tsx";
import { DiffFile, FilePath } from "./Diff.tsx";
import { splitDiff, type DiffRow } from "./diff.ts";
import { PaneStatus } from "./PaneStatus.tsx";
import { noteAuthor, noteLocation, noteState, previewFacts, previewNotes, REQUIREMENTS, runLine, sendable, sessionReviewNotes, sessionReviewRuns, SEVERITIES, usd } from "./review.ts";

/**
 * Review notes on the session's change and the review agent. Notes reach the session's agent only when sent, as one prompt. A review
 * is one metered model request that never sees the chat, so it starts only after the question that shows what is sent and what it costs.
 * Editing or removing a note, notes from a pull request and the reviewer's model stay on the computer.
 */
export function Review({ client, session, snapshot }: { client: PhoneClient; session: Session; snapshot: Snapshot }) {
  const notes = sessionReviewNotes(snapshot, session.id), runs = sessionReviewRuns(snapshot, session.id);
  // The computer puts open notes back on their lines when they are read, and reports the result through the snapshot.
  const anchored = useRead(`${session.id}:review-notes`, (signal) => client.query({ type: "review.notes", sessionId: session.id }, signal));
  const [asking, setAsking] = useState<ReviewTargetKind | null>(null);
  return (
    <section className="review" aria-label="Review">
      <ReviewRuns client={client} runs={runs} linked={Boolean(session.prUrl)} onAsk={setAsking} snapshot={snapshot} />
      <PaneStatus read={anchored} loading="Reading the review notes…" />
      <Notes client={client} session={session} notes={notes} />
      <ReviewDiff client={client} session={session} notes={notes} />
      {asking && <StartReview client={client} session={session} snapshot={snapshot} target={asking} onClose={() => setAsking(null)} />}
    </section>
  );
}

function ReviewRuns({ client, snapshot, runs, linked, onAsk }: { client: PhoneClient; snapshot: Snapshot; runs: ReviewRun[]; linked: boolean; onAsk: (target: ReviewTargetKind) => void }) {
  const { busy, error, run: act } = useAction(), last = runs[0], running = last?.status === "running";
  return (
    <section className="card" aria-label="Review agent">
      <h2>Review agent</h2>
      {last ? <>
        <p role="status"><strong>{runLine(last)}</strong> <span className="meta">by {modelName(snapshot, last.modelId)}{last.usage ? `, ${usd(last.usage.estimatedUsd)}` : ""}</span></p>
        {last.error && <p className="error">{last.error}</p>}
        {last.result && <>
          <p>{last.result.summary}</p>
          {last.result.requirements.length > 0 && <ul className="requirements" aria-label="Requirements">{last.result.requirements.map((requirement, index) => (
            <li key={index}><span className="badge" data-tone={requirement.status === "met" ? "open" : requirement.status === "missing" ? "closed" : undefined}>{REQUIREMENTS[requirement.status]}</span> {requirement.text}
              {requirement.evidence && <small> {requirement.evidence}</small>}</li>
          ))}</ul>}
        </>}
        {(last.truncation.omittedFiles.length > 0 || last.truncation.workItemBytes !== null || last.truncation.rulesBytes !== null) && <p className="hint">The reviewer did not see everything: {[
          ...(last.truncation.omittedFiles.length ? [`${last.truncation.omittedFiles.length} file${last.truncation.omittedFiles.length === 1 ? "" : "s"} only as their changed lines`] : []),
          ...(last.truncation.workItemBytes !== null ? ["the work item was cut"] : []), ...(last.truncation.rulesBytes !== null ? ["the repository rules were cut"] : [])].join(", ")}.</p>}
      </> : <p className="hint">No review of this session yet.</p>}
      <p className="hint">The reviewer sees only the change, its files, the work item and the repository's rules, never the chat. Its findings become notes below; they are advice, not an approval.</p>
      <div className="actions">
        {running ? <IconButton icon="Stop" label="Stop the review" className="danger" disabled={busy} onClick={() => void act(() => client.command({ type: "review.run.stop", runId: last.id }))} />
          : <>
            <button type="button" className="primary" onClick={() => onAsk("local")}><Icon name="Review" /> Review this change</button>
            {linked && <button type="button" onClick={() => onAsk("pull-request")}><Icon name="PR" /> Review the pull request</button>}
          </>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

/** The question before a review: what is sent, to which model, and what it is estimated to cost. Nothing is called until Start. */
function StartReview({ client, session, snapshot, target, onClose }: { client: PhoneClient; session: Session; snapshot: Snapshot; target: ReviewTargetKind; onClose: () => void }) {
  const [paths, setPaths] = useState<string[] | null>(null), [round, setRound] = useState(0), cancel = useRef<HTMLButtonElement>(null);
  const preview = useRead(`${session.id}:review-preview:${target}:${paths?.join("\n") ?? ""}:${round}`,
    (signal) => client.query({ type: "review.run.preview", sessionId: session.id, target, ...(paths ? { paths } : {}) }, signal));
  // A change over the size bound is refused until files are picked, so the files and their sizes are read for the choice.
  const files = useRead(`${session.id}:review-files`, target === "local" && preview.error ? (signal) => client.query({ type: "session.review_diff", sessionId: session.id }, signal) : null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const start = (shown: ReviewPreview) => {
    setBusy(true); setError(null);
    client.command({ type: "review.run.start", sessionId: session.id, target, expectedDigest: shown.inputDigest, confirmCost: true, ...(paths ? { paths } : {}) }).then(onClose, (failure: unknown) => {
      console.error("Starting a review from the phone failed.", failure);
      setError(refusalText(failure));
      // What was shown is no longer what would be sent: show the new size and cost before asking again.
      if (failure instanceof ClientError && failure.code === "review_input_changed") setRound((value) => value + 1);
    }).finally(() => setBusy(false));
  };
  const shown = preview.value, blocked = shown?.missing.includes("model") ?? false;
  return (
    <Sheet label="Start a review" onClose={() => { if (!busy) onClose(); }} focus={cancel}>
      <PaneStatus read={preview} loading="Reading what a review would send…" />
      {files.value?.overLimit && <PickFiles diff={files.value} chosen={paths ?? []} onChoose={(next) => setPaths(next.length ? next : null)} />}
      {shown && <>
        <dl className="facts" aria-label="Review to start">{previewFacts(shown, (id) => modelName(snapshot, id)).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
        {previewNotes(shown).map((note) => <p key={note} className="hint">{note}</p>)}
        {blocked ? <p className="notice" role="status">The review agent has no model yet. Choose one in Moguri on your computer, under Settings. A phone never picks it.</p>
          : <p>This is one metered request to that model, counted against this session's budget. The cost is an estimate.</p>}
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

function PickFiles({ diff, chosen, onChoose }: { diff: ReviewDiffResponse; chosen: readonly string[]; onChoose: (paths: string[]) => void }) {
  return (
    <fieldset>
      <legend>This change is too large to review whole. Pick the files to review.</legend>
      {diff.files.map((file) => (
        <label key={file.path} className="choice"><input type="checkbox" checked={chosen.includes(file.path)} disabled={file.binary}
          onChange={(event) => onChoose(event.target.checked ? [...chosen, file.path] : chosen.filter((path) => path !== file.path))} />
          <FilePath path={file.path} /><span className="badge">{(file.bytes / 1024).toFixed(1)} KiB</span></label>
      ))}
    </fieldset>
  );
}

function Notes({ client, session, notes }: { client: PhoneClient; session: Session; notes: ReviewNote[] }) {
  const [picked, setPicked] = useState<readonly string[] | null>(null), send = useAction(), resolve = useAction();
  const open = notes.filter(sendable), chosen = (picked ?? open.map((note) => note.id)).filter((id) => open.some((note) => note.id === id));
  const toggle = (id: string) => setPicked(chosen.includes(id) ? chosen.filter((entry) => entry !== id) : [...chosen, id]);
  const deliver = (delivery: "queue" | "steer") => void send.run(async () => {
    await client.command({ type: "review.notes.send", sessionId: session.id, noteIds: chosen, delivery, expectedRevision: session.queueRevision });
    setPicked(null);
  });
  const working = isBusy(session), writable = !session.readOnly && session.status !== "archived";
  return (
    <section aria-label="Review notes">
      <h2>Notes</h2>
      {!notes.length && <p className="empty">No review notes. Tap a line number in the change below to write one, or run a review.</p>}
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
            <div className="actions"><span className="meta">{noteAuthor(note)}</span>
              {note.state === "resolved" ? <button type="button" className="link" disabled={resolve.busy} onClick={() => void resolve.run(() => client.command({ type: "review.note.resolve", sessionId: session.id, noteId: note.id, resolved: false }))}>Reopen</button>
                : <IconButton icon="Check" label={`Resolve the note on ${noteLocation(note)}`} className="link" disabled={resolve.busy} onClick={() => void resolve.run(() => client.command({ type: "review.note.resolve", sessionId: session.id, noteId: note.id, resolved: true }))} />}
            </div>
          </li>
        ))}
      </ul>
      {resolve.error && <p className="error" role="alert">{resolve.error}</p>}
      {open.length > 0 && writable && <div className="actions">
        {working ? <>
          <button type="button" className="primary" disabled={send.busy || !chosen.length} onClick={() => deliver("steer")}>Steer with {chosen.length} {chosen.length === 1 ? "note" : "notes"}</button>
          <button type="button" disabled={send.busy || !chosen.length} onClick={() => deliver("queue")}>Queue</button>
        </> : <button type="button" className="primary" disabled={send.busy || !chosen.length} onClick={() => deliver("queue")}><Icon name="Send" /> Send {chosen.length} {chosen.length === 1 ? "note" : "notes"} to the agent</button>}
      </div>}
      {open.length > 0 && <p className="hint">{writable ? "The agent sees a note only after you send it. The picked notes go as one prompt." : "This session takes no prompts, so its notes cannot be sent."}</p>}
      {send.error && <p className="error" role="alert">{send.error}</p>}
    </section>
  );
}

interface Draft { path: string; side: "old" | "new"; line: number; text: string }

/** The session's change against its base branch. A line number starts a note on that line. */
function ReviewDiff({ client, session, notes }: { client: PhoneClient; session: Session; notes: ReviewNote[] }) {
  const [paths, setPaths] = useState<string[] | null>(null), [draft, setDraft] = useState<Draft | null>(null);
  const read = useRead(`${session.id}:${session.workspaceId}:review-diff:${paths?.join("\n") ?? ""}`, (signal) => client.query({ type: "session.review_diff", sessionId: session.id, ...(paths ? { paths } : {}) }, signal));
  const files = useMemo(() => splitDiff(read.value?.diff ?? ""), [read.value?.diff]);
  const noted = (path: string) => notes.filter((note) => note.path === path && note.state !== "resolved").length;
  const comment = (path: string) => (row: DiffRow) => {
    const side = row.kind === "remove" ? "old" : "new", line = side === "old" ? row.oldLine : row.newLine;
    if (line !== undefined) setDraft({ path, side, line, text: row.text });
  };
  return (
    <section aria-label="Change to review">
      <div className="pane-bar"><h2>Change{read.value ? ` against ${read.value.baseRef}` : ""}</h2><IconButton icon="Refresh" label="Refresh" className="link" onClick={read.reload} /></div>
      <PaneStatus read={read} loading="Reading the change…" />
      {read.value?.overLimit && <PickFiles diff={read.value} chosen={paths ?? []} onChoose={(next) => setPaths(next.length ? next : null)} />}
      {read.value && !read.value.overLimit && !read.value.files.length && <p className="empty">No change against {read.value.baseRef}.</p>}
      {paths && !read.value?.overLimit && <button type="button" className="link" onClick={() => setPaths(null)}>Pick other files</button>}
      {files.map((file) => <DiffFile key={file.path} {...file} open={files.length <= 3} comment={comment(file.path)}>
        {noted(file.path) > 0 && <p className="hint">{noted(file.path)} {noted(file.path) === 1 ? "note" : "notes"} on this file.</p>}
      </DiffFile>)}
      {draft && read.value && <AddNote client={client} session={session} target={read.value.target} draft={draft} onClose={() => setDraft(null)} />}
    </section>
  );
}

function AddNote({ client, session, target, draft, onClose }: { client: PhoneClient; session: Session; target: ReviewDiffResponse["target"]; draft: Draft; onClose: () => void }) {
  const [body, setBody] = useState(""), [severity, setSeverity] = useState<ReviewSeverity | "">(""), { busy, error, run } = useAction(), field = useRef<HTMLTextAreaElement>(null);
  const add = () => void run(() => client.command({ type: "review.note.add", sessionId: session.id, target, path: draft.path, side: draft.side, line: draft.line, endLine: draft.line, body: body.trim(),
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
