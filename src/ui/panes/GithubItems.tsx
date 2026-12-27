import { githubItemIdentity, sessionPullRequestUrls, type GithubAction, type GithubItem, type Session, type Snapshot } from "@moguri-dev/sdk";
import { useEffect, useState, type FormEvent } from "react";
import { githubWritable, type GithubProject, type GithubSelection, type SessionGithub } from "../../gateway/github.ts";
import { useAction, useRead } from "../hooks.ts";
import { Icon } from "../Icon.tsx";
import { RichText } from "../RichText.tsx";
import { itemState } from "./github-text.ts";
import { NewBranch } from "./NewBranch.tsx";
import { PaneStatus } from "./PaneStatus.tsx";
import { PullRequest } from "./PullRequest.tsx";
import { PullRequestReview } from "./PullRequestReview.tsx";
import { reviewsPullRequests } from "./review.ts";
import { ReviewPanel, useReviewedWrite } from "./ReviewedWrite.tsx";

type Kind = "issue" | "pull";
const NAMES = { issue: "issue", pull: "pull request" } as const;

/** Links an issue or pull request to the session. Nothing is checked out and no model runs. */
async function link(github: SessionGithub, session: Session, selection: GithubSelection): Promise<void> {
  const { client } = github;
  await client.refresh();
  const current = client.getState().snapshot?.sessions.find((entry) => entry.id === session.id);
  if (!current) throw new Error("This session was removed. The GitHub item is unchanged.");
  if (selection.source.kind === "pull") {
    await client.command({ type: "session.pr.associate", sessionId: session.id, source: { ...selection.source, kind: "pull", accountId: selection.context.accountId, expectedDigest: selection.digest }, expectedRevision: current.revision });
  } else await client.command({ type: "session.organize", sessionId: session.id, changes: { workItemUrl: selection.item.url, workItemId: null }, expectedRevision: current.revision });
}

/** Finds, opens, links and creates the project's issues or pull requests. */
export function GithubItems({ github, session, snapshot, kind, onOpenSession }: { github: SessionGithub; session: Session; snapshot: Snapshot; kind: Kind; onOpenSession: (id: string) => void }) {
  const name = NAMES[kind], writable = githubWritable(session, snapshot);
  const [mode, setMode] = useState<"list" | "create" | "branch">("list"), [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState(""), [search, setSearch] = useState(""), [closed, setClosed] = useState(false);
  const [number, setNumber] = useState<number | null>(null), [pages, setPages] = useState<GithubItem[]>([]), [more, setMore] = useState<number | null>(null);
  const project = useRead(`${session.id}:project`, (signal) => github.project(signal)), context = project.value, loading = useAction();
  useEffect(() => { const timer = setTimeout(() => setSearch(query.trim()), 400); return () => clearTimeout(timer); }, [query]);
  const listKey = `${session.id}:${kind}:${closed}:${search}`;
  const page = (value: GithubProject, at: number, signal?: AbortSignal) => github.page(value, search
    ? { resource: "search", query: `${search} is:${kind === "pull" ? "pr" : "issue"}${closed ? "" : " is:open"}` }
    : { resource: kind === "pull" ? "pulls" : "issues", state: closed ? "all" : "open" }, at, 30, signal);
  const list = useRead(listKey, context ? (signal) => page(context, 1, signal) : null);
  useEffect(() => { setPages([]); setMore(list.value?.nextPage ?? null); }, [list.value]);
  const items = [...list.value?.items ?? [], ...pages].filter((item) => item.kind === kind);
  return (
    <section aria-label={kind === "pull" ? "Project pull requests" : "Project issues"}>
      <PaneStatus read={project} loading="Reading the project's GitHub repository…" />
      {context && <p className="hint">{context.repository} as {context.account}</p>}
      {notice && <p className="hint" role="status">{notice}</p>}
      {mode === "create" && context && <CreateItem github={github} session={session} context={context} kind={kind} onClose={(message) => { setMode("list"); setNotice(message); list.reload(); }} />}
      {mode === "branch" && context && <NewBranch github={github} session={session} snapshot={snapshot} context={context} onClose={(message) => { setMode("list"); setNotice(message); project.reload(); }} />}
      {mode === "list" && <>
        <div className="actions">
          <button type="button" disabled={!writable || !context} onClick={() => { setNotice(null); setMode("create"); }}>New {name}</button>
          {kind === "pull" && <button type="button" disabled={!writable || !context} onClick={() => { setNotice(null); setMode("branch"); }}>New branch</button>}
        </div>
        {!writable && <p className="hint">This session can read GitHub but cannot change it.</p>}
        {number !== null && context ? <OpenItem key={number} github={github} session={session} snapshot={snapshot} context={context} kind={kind} number={number} onBack={() => setNumber(null)} onOpenSession={onOpenSession} /> : context && <>
          <div className="filters">
            <input type="search" aria-label={`Search ${name}s`} placeholder={`Search ${name}s`} value={query} onChange={(event) => setQuery(event.target.value)} />
            <button type="button" aria-pressed={closed} onClick={() => setClosed(!closed)}>Show closed</button>
          </div>
          <PaneStatus read={list} loading={`Reading ${name}s…`} />
          <ul className="list" aria-label={`Project ${name}s`}>{items.map((item) => { const state = itemState(kind, item); return (
            <li key={item.id}><button type="button" className="row" onClick={() => item.number && setNumber(item.number)}><span className="badge" data-tone={state.tone}>{state.label}</span><span className="title">{item.title}</span><span className="status">#{item.number}</span></button></li>
          ); })}</ul>
          {list.value && !items.length && <p className="empty">No {name}s found.</p>}
          {more !== null && <button type="button" disabled={loading.busy} onClick={() => void loading.run(async () => { const next = await page(context, more); setPages((current) => [...current, ...next.items]); setMore(next.nextPage); })}>Show more</button>}
          {loading.error && <p className="error" role="alert">{loading.error}</p>}
        </>}
      </>}
    </section>
  );
}

function OpenItem({ github, session, snapshot, context, kind, number, onBack, onOpenSession }: {
  github: SessionGithub; session: Session; snapshot: Snapshot; context: GithubProject; kind: Kind; number: number; onBack: () => void; onOpenSession: (id: string) => void;
}) {
  const read = useRead(`${session.id}:${kind}:${number}`, (signal) => github.item(context, kind, number, signal)), action = useAction(), selection = read.value, name = NAMES[kind], [reviewing, setReviewing] = useState(false);
  const reviewable = kind === "pull" && reviewsPullRequests(github.client.getLink().computerProtocol ?? snapshot.protocolVersion);
  const linked = Boolean(selection?.item.url && (kind === "pull" ? sessionPullRequestUrls(session, snapshot).includes(selection.item.url) : session.workItemUrl === selection.item.url));
  const startSession = (value: GithubSelection) => void action.run(async () => {
    const { projectId, workspaceId } = github.scope, { id } = await github.client.command({ type: "session.from-work", projectId, ...(workspaceId ? { workspaceId } : {}), github: { ...value.source, expectedDigest: value.digest } });
    if (!id) throw new Error("Moguri did not return the new session. Check the Sessions list before trying again.");
    onOpenSession(id);
  });
  if (reviewing) return <>
    <button type="button" className="link" onClick={() => setReviewing(false)}>‹ Pull request #{number}</button>
    <PullRequestReview client={github.client} snapshot={snapshot} projectId={github.scope.projectId} number={number} />
  </>;
  return <>
    <button type="button" className="link" onClick={onBack}>‹ All {name}s</button>
    <PaneStatus read={read} loading={`Reading the ${name}…`} />
    {selection && <>
      <div className="actions">
        <button type="button" disabled={action.busy || linked} onClick={() => void action.run(() => link(github, session, selection))}>{linked ? "Linked to this session" : "Link to this session"}</button>
        <button type="button" disabled={action.busy} onClick={() => startSession(selection)}>Start session from {name}</button>
        {reviewable && <button type="button" onClick={() => setReviewing(true)}><Icon name="Review" /> Review with the agent</button>}
      </div>
      {kind === "pull" && !reviewable && <p className="hint">Reviewing a pull request without a chat needs a newer Moguri on your computer. Update it there.</p>}
      {action.error && <p className="error" role="alert">{action.error}</p>}
      {kind === "pull" ? <PullRequest github={github} session={session} snapshot={snapshot} selection={selection} reload={read.reload} refreshing={read.loading} /> : <Issue selection={selection} />}
    </>}
  </>;
}

export function Issue({ selection: { item } }: { selection: GithubSelection }) {
  const state = itemState("issue", item);
  return (
    <article aria-label={`Issue ${item.number}`}>
      <h2>{item.title} <span className="muted">#{item.number}</span></h2>
      <p className="meta"><span className="badge" data-tone={state.tone}>{state.label}</span> {item.author}{item.labels?.map((label) => <span key={label.name} className="badge label">{label.name}</span>)}</p>
      <RichText text={item.body || "No description."} />
      {item.url && <a className="button" href={item.url} target="_blank" rel="noopener noreferrer">Open on GitHub</a>}
    </article>
  );
}

function CreateItem({ github, session, context, kind, onClose }: { github: SessionGithub; session: Session; context: GithubProject; kind: Kind; onClose: (notice: string | null) => void }) {
  const name = NAMES[kind], [title, setTitle] = useState(""), [body, setBody] = useState(""), [base, setBase] = useState(context.defaultBranch);
  const [head, setHead] = useState(context.branch === "(detached)" ? "" : context.branch), [draft, setDraft] = useState(true), write = useReviewedWrite(github, () => {});
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { repository, account } = context;
    const action: GithubAction = kind === "pull" ? { kind: "github.pr.create", repository, account, title, body, base, head, draft } : { kind: "github.issue.create", repository, account, title, body };
    void write.start(`Create ${name}`, action, async (created) => {
      if (!created?.url) throw new Error(`The ${name} was created, but GitHub did not return its address. Find it in the list and link it.`);
      try { await link(github, session, await github.item(context, kind, githubItemIdentity(created.url).number)); }
      catch (failure) { throw new Error(`Created ${name} #${created.number}, but it could not be linked: ${failure instanceof Error ? failure.message : "link it from the list"}`, { cause: failure }); }
      onClose(`Created and linked ${name} #${created.number}.`);
    });
  };
  // An edit after the review would send something the user did not see.
  const locked = write.busy || write.pending !== null;
  return (
    <form className="card" onSubmit={submit} aria-label={`New ${name}`}>
      <h2>New {name}</h2>
      <fieldset disabled={locked}>
        <label>Title<input required maxLength={256} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
        <label>Description<textarea rows={6} maxLength={64 * 1024} value={body} onChange={(event) => setBody(event.target.value)} /></label>
        {kind === "pull" && <>
          <label>Base branch<input required value={base} onChange={(event) => setBase(event.target.value)} /></label>
          <label>Head branch<input required value={head} onChange={(event) => setHead(event.target.value)} /></label>
          <label className="choice"><input type="checkbox" checked={draft} onChange={(event) => setDraft(event.target.checked)} />Create as draft</label>
          <p className="hint">The head branch must already be on GitHub. New branch can put it there.</p>
        </>}
      </fieldset>
      {!write.pending && <div className="actions"><button type="submit" className="primary" disabled={locked || !title.trim()}>Review {name}</button><button type="button" disabled={write.busy} onClick={() => onClose(null)}>Cancel</button></div>}
      <ReviewPanel write={write} />
    </form>
  );
}
