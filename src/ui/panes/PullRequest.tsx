import type { GithubAction, GithubItem, Session, Snapshot } from "@moguri-dev/sdk";
import { useState, type FormEvent } from "react";
import { githubWritable, type GithubPages, type GithubSelection, type SessionGithub } from "../../gateway/github.ts";
import { useRead, type PaneRead } from "../hooks.ts";
import { IconButton } from "../Icon.tsx";
import { RichText } from "../RichText.tsx";
import { Sheet } from "../Sheet.tsx";
import { Tabs } from "../Tabs.tsx";
import { CiWatch } from "./CiWatch.tsx";
import { ACTIVITY_FILTERS, activityText, CHECK_GROUPS, checkGroup, checksSummary, filterActivity, itemState, relativeTime, type ActivityFilter } from "./github-text.ts";
import { PaneStatus } from "./PaneStatus.tsx";
import { PullRequestFiles } from "./PullRequestFiles.tsx";
import { ReviewPanel, useReviewedWrite, type ReviewedWrite } from "./ReviewedWrite.tsx";

type View = "description" | "files" | "reviews" | "checks" | "commits";
const MERGES = [["merge", "Create a merge commit", "Keeps every commit and adds a merge commit."], ["squash", "Squash and merge", "Combines the commits into one on the base branch."],
  ["rebase", "Rebase and merge", "Replays each commit onto the base branch."]] as const;
export interface Checks { items: GithubItem[]; workflows: Map<number, string>; more: boolean }

/** A pull request linked to the session, read through its project's account. */
export function LinkedPullRequest({ github, session, snapshot, url }: { github: SessionGithub; session: Session; snapshot: Snapshot; url: string }) {
  const read = useRead(`${session.id}:${url}`, (signal) => github.linked(url, signal));
  return <>
    <PaneStatus read={read} loading="Reading the pull request…" />
    {read.value && <PullRequest github={github} session={session} snapshot={snapshot} selection={read.value} reload={read.reload} refreshing={read.loading} />}
  </>;
}

/** The desktop's pull request view: state, merge, branch and revert buttons, then Description, Files, Reviews, Checks and Commits. */
export function PullRequest({ github, session, snapshot, selection, reload, refreshing }: {
  github: SessionGithub; session: Session; snapshot: Snapshot; selection: GithubSelection; reload: () => void; refreshing: boolean;
}) {
  const { context, item } = selection, { repository, account } = selection.source, number = selection.source.number, head = item.headSha;
  const key = `${session.id}:${repository}#${number}@${head ?? "none"}`;
  const [view, setView] = useState<View>("description"), [menu, setMenu] = useState<"merge" | "revert" | null>(null), [reverted, setReverted] = useState<GithubItem | null>(null);
  const write = useReviewedWrite(github, reload);
  const allowed = githubWritable(session, snapshot), writable = allowed && item.state === "open" && !write.busy, state = itemState("pull", item);
  const timeline = useRead<{ timeline: GithubPages; threads: GithubPages }>(`${key}:reviews`, view !== "reviews" ? null : async (signal) => {
    const [entries, threads] = await Promise.all([github.all(context, { resource: "timeline", number }, signal), github.all(context, { resource: "threads", number }, signal)]);
    return { timeline: entries, threads };
  });
  const checks = useRead<Checks>(`${key}:checks`, !head ? null : async (signal) => {
    const [items, runs] = await Promise.all([github.all(context, { resource: "checks", headSha: head }, signal), github.all(context, { resource: "runs", headSha: head }, signal)]);
    return { items: items.items, more: items.more, workflows: new Map(runs.items.map((run) => [run.id, run.title])) };
  });
  const commits = useRead(`${key}:commits`, view !== "commits" ? null : (signal) => github.all(context, { resource: "commits", number }, signal));
  const send = (label: string, action: GithubAction, after?: (resource: GithubItem | null) => void) => { setMenu(null); void write.start(label, action, after); };
  const target = { repository, account, number };
  const failing = checks.value?.items.filter((check) => checkGroup(check) === "failing").length ?? 0;
  const tabs: { id: View; label: string }[] = [
    { id: "description", label: "Description" }, { id: "files", label: item.changedFiles === undefined ? "Files" : `Files ${item.changedFiles}` }, { id: "reviews", label: "Reviews" },
    { id: "checks", label: checks.value?.items.length ? failing ? `Checks ${failing} failing` : `Checks ${checks.value.items.length}` : "Checks" },
    { id: "commits", label: item.commits === undefined ? "Commits" : `Commits ${item.commits}` },
  ];
  return (
    <section className="pull-request" aria-label={`Pull request ${number}`}>
      <h2>{item.title} <span className="muted">#{number}</span></h2>
      <p className="meta"><span className="badge" data-tone={state.tone}>{state.label}</span> {item.author} wants <code>{item.head}</code> into <code>{item.base}</code></p>
      <div className="actions">
        {item.state === "open" && <>
          <button type="button" disabled={!writable} onClick={() => send(item.draft ? "Mark ready for review" : "Convert to draft", { kind: "github.pr.draft", ...target, draft: !item.draft })}>{item.draft ? "Ready for review" : "Convert to draft"}</button>
          <button type="button" className="primary" disabled={!writable || item.draft} onClick={() => setMenu("merge")}>Merge</button>
        </>}
        {item.state === "merged" && <>
          {item.head && item.headBranch === "exists" && (!item.headRepository || item.headRepository.toLowerCase() === repository.toLowerCase()) &&
            <button type="button" disabled={!allowed || write.busy} onClick={() => send(`Delete branch ${item.head}`, { kind: "github.branch.delete", ...target, branch: item.head! })}>Delete branch</button>}
          <button type="button" disabled={!allowed || write.busy} onClick={() => setMenu("revert")}>Revert</button>
        </>}
        <IconButton icon="Refresh" label={refreshing ? "Refreshing…" : "Refresh"} disabled={refreshing || write.busy} onClick={() => { reload(); checks.reload(); timeline.reload(); commits.reload(); }} />
        {item.url && <a className="button" href={item.url} target="_blank" rel="noopener noreferrer">Open on GitHub</a>}
      </div>
      {!allowed && <p className="hint">This session cannot change GitHub. Use an agent session on this computer that is not read-only.</p>}
      {allowed && item.state === "open" && item.draft && <p className="hint">Mark it ready for review before merging.</p>}
      <ReviewPanel write={write} />
      {reverted?.url && <p className="hint" role="status">The revert is pull request <a href={reverted.url} target="_blank" rel="noopener noreferrer">#{reverted.number}</a>.</p>}
      {menu === "merge" && <Sheet label="Merge pull request" onClose={() => setMenu(null)}>
        {MERGES.map(([method, title, detail]) => <button key={method} type="button" className="option" onClick={() => send(title, { kind: "github.pr.merge", ...target, method })}><strong>{title}</strong><small>{detail}</small></button>)}
      </Sheet>}
      {menu === "revert" && <Sheet label="Revert pull request" onClose={() => setMenu(null)}>
        {[false, true].map((draft) => <button key={String(draft)} type="button" className="option" onClick={() => send(draft ? "Open a draft revert pull request" : "Open a revert pull request", { kind: "github.pr.revert", ...target, draft }, setReverted)}>
          <strong>{draft ? "Open it as a draft" : "Open a revert pull request"}</strong><small>GitHub undoes these changes on a new branch. Nothing is merged.</small></button>)}
      </Sheet>}
      <Tabs className="tabs inner" label="Pull request" tabs={tabs} selected={view} onSelect={setView} />
      <div role="tabpanel" aria-label={tabs.find((tab) => tab.id === view)!.label}>
        {view === "description" && <Description key={key} github={github} selection={selection} writable={writable} write={write} />}
        {view === "files" && <PullRequestFiles key={key} github={github} session={session} snapshot={snapshot} selection={selection} writable={writable} />}
        {view === "reviews" && <Reviews read={timeline} />}
        {view === "checks" && <>
          {!head && <p className="error" role="alert">GitHub reported no commit for this pull request, so its checks are unknown.</p>}
          <PaneStatus read={checks} loading="Reading checks…" />
          {checks.value && <ChecksList checks={checks.value} />}
          {head && item.state === "open" && <CiWatch github={github} session={session} snapshot={snapshot} selection={selection} writable={allowed} onSettled={checks.reload} />}
        </>}
        {view === "commits" && <>
          <PaneStatus read={commits} loading="Reading commits…" />
          {commits.value && <CommitList commits={commits.value} />}
        </>}
      </div>
    </section>
  );
}

function Description({ github, selection, writable, write }: { github: SessionGithub; selection: GithubSelection; writable: boolean; write: ReviewedWrite }) {
  const { item } = selection, { repository, account, number } = selection.source, target = { repository, account, number };
  const [editing, setEditing] = useState(false), [title, setTitle] = useState(item.title), [body, setBody] = useState(item.body);
  const changed = title !== item.title || body !== item.body, labels = (item.labels ?? []).map((label) => label.name);
  const toggle = (list: readonly string[], value: string, selected: boolean) => selected ? list.filter((entry) => entry !== value) : [...list, value];
  const save = (event: FormEvent) => {
    event.preventDefault();
    void write.start("Update title and description", { kind: "github.pr.update", ...target, ...(title !== item.title ? { title } : {}), ...(body !== item.body ? { body } : {}) }, () => setEditing(false));
  };
  return <>
    <div className="choices" role="group" aria-label="Reviewers, assignees and labels">
      <PeoplePicker github={github} selection={selection} label="Reviewers" resource="assignees" values={item.reviewers ?? []} disabled={!writable}
        toggle={(login, selected) => void write.start(selected ? `Remove review request for ${login}` : `Request review from ${login}`, { kind: "github.pr.reviewers", ...target, operation: selected ? "remove" : "request", reviewers: [login] })} />
      <PeoplePicker github={github} selection={selection} label="Assignees" resource="assignees" values={item.assignees ?? []} disabled={!writable}
        toggle={(login, selected) => void write.start(selected ? `Unassign ${login}` : `Assign ${login}`, { kind: "github.issue.assignees", ...target, assignees: toggle(item.assignees ?? [], login, selected) })} />
      <PeoplePicker github={github} selection={selection} label="Labels" resource="labels" values={labels} disabled={!writable}
        toggle={(name, selected) => void write.start(selected ? `Remove label ${name}` : `Add label ${name}`, { kind: "github.issue.labels", ...target, labels: toggle(labels, name, selected) })} />
    </div>
    {editing ? (
      <form onSubmit={save} aria-label="Edit pull request">
        <label>Title<input required maxLength={256} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
        <label>Description<textarea rows={12} maxLength={64 * 1024} value={body} onChange={(event) => setBody(event.target.value)} /></label>
        <div className="actions"><button type="submit" className="primary" disabled={!writable || !changed || !title.trim()}>Review changes</button>
          <button type="button" onClick={() => { setEditing(false); setTitle(item.title); setBody(item.body); }}>Cancel</button></div>
      </form>
    ) : <>
      <RichText text={item.body || "No description."} />
      <button type="button" className="link" disabled={!writable} onClick={() => setEditing(true)}>Edit title and description</button>
    </>}
  </>;
}

function PeoplePicker({ github, selection, label, resource, values, disabled, toggle }: {
  github: SessionGithub; selection: GithubSelection; label: string; resource: "assignees" | "labels"; values: readonly string[]; disabled: boolean; toggle: (value: string, selected: boolean) => void;
}) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState("");
  const options = useRead(`${selection.context.repository}:${resource}`, open ? (signal) => github.all(selection.context, { resource }, signal) : null);
  const names = [...new Set([...values, ...(options.value?.items ?? []).map((option) => option.title)])].filter((name) => name.toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <button type="button" aria-label={`${label}: ${values.length ? values.join(", ") : "none"}`} onClick={() => setOpen(true)}>{label}{values.length > 0 && <span className="muted">: {values.join(", ")}</span>}</button>
    {open && <Sheet label={label} onClose={() => setOpen(false)}>
      <input type="search" aria-label={`Search ${label.toLowerCase()}`} placeholder="Search" value={query} onChange={(event) => setQuery(event.target.value)} />
      <PaneStatus read={options} loading="Loading…" />
      {names.map((name) => { const selected = values.includes(name); return (
        <button key={name} type="button" className="option" role="checkbox" aria-checked={selected} disabled={disabled} onClick={() => { setOpen(false); toggle(name, selected); }}>{selected ? "✓ " : ""}{name}</button>
      ); })}
      {options.value && !names.length && <p className="empty">No matches.</p>}
    </Sheet>}
  </>;
}

function Reviews({ read }: { read: PaneRead<{ timeline: GithubPages; threads: GithubPages }> }) {
  const [filter, setFilter] = useState<ActivityFilter>("all"), [newest, setNewest] = useState(false);
  const entries = read.value ? filterActivity(read.value.timeline.items, read.value.threads.items, filter, newest) : [];
  return <>
    <div className="filters">
      <select aria-label="Show activity" value={filter} onChange={(event) => setFilter(ACTIVITY_FILTERS.find((option) => option.id === event.target.value)?.id ?? "all")}>{ACTIVITY_FILTERS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select>
      <select aria-label="Sort activity" value={newest ? "newest" : "oldest"} onChange={(event) => setNewest(event.target.value === "newest")}><option value="oldest">Oldest first</option><option value="newest">Newest first</option></select>
    </div>
    <PaneStatus read={read} loading="Reading reviews…" />
    {read.value && !entries.length && <p className="empty">{filter === "unresolved" ? "No unresolved review threads." : "No activity of this kind yet."}</p>}
    <ol className="activity" aria-label="Pull request activity">
      {entries.map((entry, index) => (
        <li key={`${entry.kind}:${entry.id}:${index}`} className={entry.body && entry.state !== "renamed" ? "message" : ""}>
          <p className="meta"><strong>{entry.author ?? "Someone"}</strong> {activityText(entry)} <time dateTime={entry.updatedAt ?? undefined}>{relativeTime(entry.updatedAt)}</time>{entry.url && <> <a href={entry.url} target="_blank" rel="noopener noreferrer">Open</a></>}</p>
          {entry.body && entry.state !== "renamed" && <RichText text={entry.body} />}
        </li>
      ))}
    </ol>
    {read.value?.timeline.more && <p className="hint">Older activity is on GitHub.</p>}
  </>;
}

function ChecksList({ checks }: { checks: Checks }) {
  return <>
    <p role="status">{checksSummary(checks.items)}</p>
    {CHECK_GROUPS.map((group) => {
      const items = checks.items.filter((check) => checkGroup(check) === group.id);
      return items.length > 0 && (
        <details key={group.id} open={group.id !== "passed" && group.id !== "skipped"} className="check-group">
          <summary>{group.label} <span className="badge">{items.length}</span></summary>
          <ul className="links">{items.map((check) => {
            const workflow = check.runId ? checks.workflows.get(check.runId) : undefined, name = workflow ? `${workflow} / ${check.title}` : check.title;
            return <li key={`${check.id}:${check.title}`}>{check.url ? <a href={check.url} target="_blank" rel="noopener noreferrer">{name}</a> : name}</li>;
          })}</ul>
        </details>
      );
    })}
    {checks.more && <p className="hint">Only the first {checks.items.length} checks are shown.</p>}
  </>;
}

function CommitList({ commits }: { commits: GithubPages }) {
  if (!commits.items.length) return <p className="empty">No commits reported.</p>;
  return <>
    <ul className="links" aria-label="Commits">{[...commits.items].reverse().map((commit) => (
      <li key={commit.headSha ?? commit.id}>{commit.url ? <a href={commit.url} target="_blank" rel="noopener noreferrer">{commit.title}</a> : commit.title}
        <p className="meta"><code>{commit.headSha?.slice(0, 7)}</code> {commit.author} {relativeTime(commit.updatedAt)}</p></li>
    ))}</ul>
    {commits.more && <p className="hint">Only the first {commits.items.length} commits are shown.</p>}
  </>;
}
