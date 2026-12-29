import { autonomyLabel, envLabel, sessionLocalFolder, type Session, type Snapshot } from "@moguri-dev/sdk";
import { useMemo, useState } from "react";
import type { PhoneClient } from "../../gateway/client.ts";
import { CopyButton } from "../CopyButton.tsx";
import { useRead, useWhile } from "../hooks.ts";
import { IconButton } from "../Icon.tsx";
import { RichText } from "../RichText.tsx";
import { DiffFile } from "./Diff.tsx";
import { kupoDecisionModel, sessionOptions } from "../model.ts";
import { splitDiff } from "./diff.ts";
import { PaneStatus } from "./PaneStatus.tsx";

const LIVE_MS = 5000;

/** A group chat spans several repositories, so its user picks one; every other session has exactly one root. */
function RepositoryPicker({ session, value, onChange }: { session: Session; value: string; onChange: (projectId: string) => void }) {
  return session.repositories ? <label>Repository<select value={value} onChange={(event) => onChange(event.target.value)}>{session.repositories.map((entry) => <option key={entry.projectId} value={entry.projectId}>{entry.name}</option>)}</select></label> : null;
}
const firstRepository = (session: Session) => session.repositories?.[0]?.projectId ?? "";

/** The session's uncommitted work: changed files and their diff, followed while a turn runs. */
export function Changes({ client, session }: { client: PhoneClient; session: Session }) {
  const [repository, setRepository] = useState(() => firstRepository(session));
  return (
    <section aria-label="Local changes">
      <RepositoryPicker session={session} value={repository} onChange={setRepository} />
      <ChangesView id={`${session.id}:${session.workspaceId}:${repository}`} live={session.turnId !== null}
        read={(signal) => client.query({ type: "session.git", sessionId: session.id, diff: true, ...(repository ? { repository } : {}) }, signal)} />
    </section>
  );
}
/** The Git state of one folder on the computer, read again while something works in it. */
export function ChangesView({ id, live, read: git }: { id: string; live: boolean; read: (signal: AbortSignal) => Promise<{ branch: string; status: string; diff: string }> }) {
  const read = useRead(`${id}:git`, git);
  useWhile(live, LIVE_MS, read.reload);
  const files = useMemo(() => splitDiff(read.value?.diff ?? ""), [read.value?.diff]);
  return (
    <>
      <PaneStatus read={read} loading="Reading local changes…" />
      {read.value && <>
        <div className="pane-bar"><strong>{read.value.branch}</strong><IconButton icon="Refresh" label="Refresh" className="link" onClick={read.reload} /></div>
        {read.value.status ? <pre className="status-lines" aria-label="Changed files">{read.value.status}</pre> : <p className="empty">No local changes.</p>}
        {files.map((file) => <DiffFile key={file.path} {...file} open={files.length <= 3} />)}
        {read.value.status && !files.length && <p className="hint">New files are listed above and have no diff yet.</p>}
      </>}
    </>
  );
}

/** The session's folder, read-only. Protected paths and links stay hidden, as on the computer. */
export function Files({ client, session }: { client: PhoneClient; session: Session }) {
  const [repository, setRepository] = useState(() => firstRepository(session)), id = `${session.id}:${session.workspaceId}:${repository}`;
  const bound = { sessionId: session.id, ...(repository ? { repository } : {}) };
  return (
    <section aria-label="Files">
      <RepositoryPicker session={session} value={repository} onChange={setRepository} />
      <FilesView key={id} id={id} list={(path, signal) => client.query({ type: "session.files", path, ...bound }, signal)} open={(path, signal) => client.query({ type: "session.file", path, ...bound }, signal)} />
    </section>
  );
}
/** One folder on the computer, read-only, with the file that was opened in it. */
export function FilesView({ id, list, open }: { id: string; list: (path: string, signal: AbortSignal) => Promise<{ entries: string[] }>; open: (path: string, signal: AbortSignal) => Promise<{ text: string }> }) {
  const [folder, setFolder] = useState("."), [file, setFile] = useState<string | null>(null);
  const entries = useRead(`${id}:${folder}`, (signal) => list(folder, signal));
  const content = useRead(`${id}:${file}:file`, file ? (signal) => open(file, signal) : null);
  const up = () => { if (file) setFile(null); else setFolder(folder.includes("/") ? folder.slice(0, folder.lastIndexOf("/")) : "."); };
  return (
    <>
      <div className="pane-bar"><button type="button" className="link" disabled={!file && folder === "."} onClick={up}>‹ {file ? "Folder" : "Up"}</button><strong className="path">{file ?? (folder === "." ? "Session folder" : folder)}</strong>
        {content.value && <CopyButton className="link" text={content.value.text} label="Copy file" />}</div>
      {file ? <>
        <PaneStatus read={content} loading="Reading the file…" />
        {content.value && <pre className="file-text" tabIndex={0} aria-label={`File ${file}`}>{content.value.text || "(empty)"}</pre>}
      </> : <>
        <PaneStatus read={entries} loading="Reading the folder…" />
        <ul className="list entries" aria-label="Folder">{entries.value?.entries.map((entry) => (
          <li key={entry}><button type="button" className="option" onClick={() => entry.endsWith("/") ? setFolder(entry.slice(0, -1)) : setFile(entry)}>{entry.slice(folder === "." ? 0 : folder.length + 1)}</button></li>
        ))}</ul>
        {entries.value && !entries.value.entries.length && <p className="empty">No readable files here.</p>}
      </>}
    </>
  );
}

const STEPS = { pending: "To do", in_progress: "In progress", done: "Done" } as const;
export function PlanSteps({ steps }: { steps: readonly { text: string; status: keyof typeof STEPS }[] }) {
  return <><p className="hint">{steps.filter((step) => step.status === "done").length} of {steps.length} done</p>
    <ol className="plan">{steps.map((step, index) => <li key={index} data-step={step.status}><span>{step.text}</span><span className="badge">{STEPS[step.status]}</span></li>)}</ol></>;
}
/** The agent's current plan, and the project's plan file. */
export function Plan({ client, session }: { client: PhoneClient; session: Session }) {
  const [file, setFile] = useState(false);
  const current = session.turnId ?? session.messages.findLast((message) => message.role === "user")?.turnId ?? null;
  const plan = session.taskPlan && session.taskPlan.turnId === current ? session.taskPlan : null;
  const read = useRead(`${session.id}:${session.workspaceId}:plan`, file ? (signal) => client.query({ type: "plan.read", sessionId: session.id }, signal) : null);
  return (
    <section aria-label="Plan">
      {plan ? <><h2>{plan.title}</h2><PlanSteps steps={plan.steps} /></>
        : <p className="empty">The agent has no plan for this turn.</p>}
      {session.projectId && <button type="button" aria-expanded={file} onClick={() => setFile(!file)}>{file ? "Hide plan file" : "Show plan file"}</button>}
      {file && <><PaneStatus read={read} loading="Reading the plan file…" />{read.value && (read.value.exists ? <><p className="hint path">{read.value.path}</p><RichText text={read.value.text} /></> : <p className="empty">This project has no plan file.</p>)}
        <p className="hint">Edit the plan file on your computer.</p></>}
    </section>
  );
}

/** What this session runs with and what it has used. Only values Moguri recorded; a missing one is said to be unknown. */
export function Insights({ session, snapshot }: { session: Session; snapshot: Snapshot }) {
  const known = session.usage.filter((usage) => usage.totalTokens !== null), tokens = known.reduce((sum, usage) => sum + (usage.totalTokens ?? 0), 0);
  const folder = sessionLocalFolder(session, snapshot), seconds = session.usage.reduce((sum, usage) => sum + (usage.requestMs ?? 0), 0) / 1000;
  const decisionModel = kupoDecisionModel(snapshot, session.controls);
  const rows: [string, string][] = [
    ["Runs on", envLabel(session.controls.env)], ["Model", session.controls.modelId ?? "Not selected"], ["Effort", sessionOptions(snapshot, session.controls).effort], ...(decisionModel ? [["Kupo decision model", `${decisionModel} (set on your computer)`] as [string, string]] : []), ["Autonomy", autonomyLabel(session.controls.autonomy)],
    ["Budget", session.controls.budget?.kind === "limited" ? "Session limit" : "No session limit"], ["Project", session.repositories?.map((entry) => entry.name).join(", ") ?? snapshot.projects.find((entry) => entry.id === session.projectId)?.name ?? "None"],
    ["Folder", folder.path ?? "Not on this computer"], ["Profile", snapshot.profile?.name ?? snapshot.profileId], ["Model calls", String(session.usage.length)],
    ["Tokens", !session.usage.length ? "None yet" : !known.length ? "Unknown" : `${tokens.toLocaleString()}${known.length < session.usage.length ? " and some unknown" : ""}`],
    ["Request time", `${seconds.toFixed(1)} s`],
  ];
  return (
    <section aria-label="Insights">
      <dl className="facts">{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd className="path">{value}</dd></div>)}<div><dt>Session ID</dt><dd className="path"><code>{session.id}</code> <CopyButton className="link" text={session.id} label="Copy session ID" /></dd></div></dl>
      {session.usage.length > 0 && <details><summary>Each model call</summary><ul className="links">{session.usage.map((usage) => <li key={usage.stepId}>{usage.modelId}<p className="meta">{usage.role}, {usage.totalTokens === null ? "tokens unknown" : `${usage.totalTokens.toLocaleString()} tokens`}</p></li>)}</ul></details>}
      {session.lastError && <p className="error">{session.lastError}</p>}
    </section>
  );
}
