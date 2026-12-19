import type { GithubItem, Session, Snapshot } from "@moguri-dev/sdk";
import { useMemo, useState, type FormEvent } from "react";
import type { GithubSelection, SessionGithub } from "../../gateway/github.ts";
import { useRead } from "../hooks.ts";
import { patchRows, type DiffRow } from "./diff.ts";
import { DiffFile } from "./Diff.tsx";
import { PaneStatus } from "./PaneStatus.tsx";
import { ReviewPanel, useReviewedWrite } from "./ReviewedWrite.tsx";
import { Tour } from "./Tour.tsx";

/** Changed files at the pull request's exact commit, as a diff with review comments or as the agent's guided tour. */
export function PullRequestFiles({ github, session, snapshot, selection, writable }: { github: SessionGithub; session: Session; snapshot: Snapshot; selection: GithubSelection; writable: boolean }) {
  const { context, item } = selection, head = item.headSha, number = selection.source.number;
  const [tour, setTour] = useState(false);
  const files = useRead(`${context.repository}#${number}@${head}:files`, !head ? null : (signal) => github.all(context, { resource: "files", number, headSha: head }, signal));
  return <>
    <div className="actions" role="group" aria-label="Files view">
      <button type="button" aria-pressed={!tour} onClick={() => setTour(false)}>Diff</button>
      <button type="button" aria-pressed={tour} onClick={() => setTour(true)}>Tour</button>
    </div>
    {!head && <p className="error" role="alert">GitHub reported no commit for this pull request, so there is no diff.</p>}
    <PaneStatus read={files} loading="Reading changed files…" />
    {tour ? <Tour github={github} session={session} snapshot={snapshot} selection={selection} files={files.value?.items ?? null} /> : <>
      {files.value?.items.map((file) => <ChangedFile key={file.path ?? file.title} github={github} selection={selection} file={file} writable={writable} open={files.value!.items.length <= 3} />)}
      {files.value?.more && <p className="hint">Only the first {files.value.items.length} files are shown.</p>}
    </>}
  </>;
}

interface Target { line: number; side: "LEFT" | "RIGHT" }
function ChangedFile({ github, selection, file, writable, open }: { github: SessionGithub; selection: GithubSelection; file: GithubItem; writable: boolean; open: boolean }) {
  const path = file.path ?? file.title, rows = useMemo(() => patchRows(file.patch ?? ""), [file.patch]);
  const [target, setTarget] = useState<Target | null>(null), [body, setBody] = useState(""), [full, setFull] = useState(false);
  const write = useReviewedWrite(github, () => {});
  const comment = (row: DiffRow) => setTarget(row.kind === "remove" ? { line: row.oldLine!, side: "LEFT" } : { line: row.newLine!, side: "RIGHT" });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!target) return;
    const { repository, account, number } = selection.source;
    void write.start(`Comment on ${path} line ${target.line}`, { kind: "github.review.comment", repository, account, number, path, line: target.line, side: target.side, body: body.trim() },
      () => { setTarget(null); setBody(""); });
  };
  const note = [file.state !== "modified" ? `${file.state[0]?.toUpperCase()}${file.state.slice(1)} file.` : "", file.patch == null ? "GitHub sent no text diff (binary, too large or unavailable)." : ""].filter(Boolean).join(" ");
  return (
    <DiffFile path={path} rows={rows} additions={file.additions ?? 0} deletions={file.deletions ?? 0} note={note || null} open={open} {...(writable ? { comment } : {})}>
      <div className="actions">
        {writable && rows.length > 0 && <button type="button" onClick={() => { const row = rows.find((entry) => entry.kind === "add") ?? rows.find((entry) => entry.kind === "remove"); if (row) comment(row); }}>Comment</button>}
        {file.state !== "removed" && file.patch != null && <button type="button" aria-pressed={full} onClick={() => setFull(!full)}>Full file</button>}
      </div>
      {target && <form onSubmit={submit} aria-label={`Review comment on ${path}`}>
        <label>{target.side === "LEFT" ? "Comment on removed line" : "Comment on line"}<input type="number" min={1} required value={target.line} onChange={(event) => setTarget({ ...target, line: Math.max(1, Math.trunc(Number(event.target.value)) || 1) })} /></label>
        <label>Comment<textarea rows={3} required maxLength={64 * 1024} value={body} onChange={(event) => setBody(event.target.value)} /></label>
        <div className="actions"><button type="submit" className="primary" disabled={write.busy || !body.trim()}>Review comment</button><button type="button" onClick={() => setTarget(null)}>Cancel</button></div>
      </form>}
      <ReviewPanel write={write} />
      {full && <FullFile github={github} selection={selection} path={path} />}
    </DiffFile>
  );
}

function FullFile({ github, selection, path }: { github: SessionGithub; selection: GithubSelection; path: string }) {
  const { context, item } = selection, head = item.headSha!;
  const read = useRead(`${context.repository}@${head}:${path}`, async (signal) => {
    const file = (await github.page(context, { resource: "contents", path, ref: head }, 1, 1, signal)).items[0];
    if (!file || file.state !== "file") throw new Error("The file at this commit could not be read.");
    if (file.conclusion) throw new Error(file.conclusion === "binary" ? "This file is binary." : "This file is too large to show here.");
    return file.body;
  });
  return <><PaneStatus read={read} loading="Reading the file…" />{read.value !== null && <pre className="file-text" tabIndex={0} aria-label={`File ${path}`}>{read.value}</pre>}</>;
}
