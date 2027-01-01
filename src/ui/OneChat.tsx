import { arrangeGithubFeed, oneChatCommandProblem, oneChatCommands, oneChatSuggestions, oneChatView, type GithubFeedGroup, type GithubFeedItem, type GithubFeedProblem, type OneChatCard, type OneChatCardState, type Session, type Snapshot } from "@moguri-dev/sdk";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { attachmentName } from "../gateway/files.ts";
import { Composer, type Fill } from "./Composer.tsx";
import { useAction, useRead } from "./hooks.ts";
import { Icon, IconButton } from "./Icon.tsx";
import { isBusy, openQuestions } from "./model.ts";
import { RichText } from "./RichText.tsx";
import { ApprovalCard, Questions } from "./SessionScreen.tsx";
import { CommandHints } from "./CommandHints.tsx";
import { Tabs } from "./Tabs.tsx";

const STATES: Record<OneChatCardState, string> = { working: "Working", waiting: "Waiting", needs_you: "Needs you", done: "Done", failed: "Failed", stopped: "Stopped" };
const DOTS: Record<OneChatCardState, string> = { working: "running", waiting: "queued", needs_you: "approval", done: "completed", failed: "failed", stopped: "stopped" };
const KINDS: Record<GithubFeedItem["kind"], string> = { pull: "Pull requests", dependency: "Dependency updates", vulnerability: "Vulnerabilities" };
const when = (at: string) => new Date(at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
type View = "chat" | "projects" | "github";

const checksText = (checks: OneChatCard["pullRequests"][number]["checks"]) => checks?.failed ? `, ${checks.failed} failed checks` : checks?.running ? ", checks running" : checks?.total ? ", checks passed" : "";

/** One task: what its agent said last, what it waits for, and how to answer or correct it. */
function TaskCard({ client, snapshot, card, onOpen, onWrongProject }: { client: PhoneClient; snapshot: Snapshot; card: OneChatCard; onOpen: (sessionId: string) => void; onWrongProject: (card: OneChatCard) => void }) {
  const [reply, setReply] = useState<string | null>(null), { busy, error, run } = useAction();
  const session = snapshot.sessions.find((candidate) => candidate.id === card.sessionId);
  if (!session) return null;
  const questions = openQuestions(snapshot, session.id), project = snapshot.projects.find((candidate) => candidate.id === card.projectId)?.name ?? "Removed project";
  const text = reply?.trim() ?? "", problem = oneChatCommandProblem(text, true);
  const stop = () => client.command({ type: "session.stop", sessionId: session.id });
  const send = () => void run(async () => {
    await (text === "/stop" ? stop() : client.command({ type: "queue.add", sessionId: session.id, text, expectedRevision: session.queueRevision }));
    setReply(null);
  });
  return (
    <article className="card task" aria-label={`Task ${card.title}`}>
      <h3><span className={`dot ${DOTS[card.state]}`} aria-hidden="true" /> {card.title}</h3>
      <p className="hint">{STATES[card.state]}, {project}, {when(card.updatedAt)}{card.reason ? `. ${card.reason}` : ""}</p>
      {card.reply && <RichText text={card.reply} />}
      {card.pullRequests.length > 0 && <ul className="plain">{card.pullRequests.map((link) => (
        <li key={link.url}><a href={link.url} target="_blank" rel="noopener noreferrer">{link.repo}#{link.number}</a> <span className="hint">{link.state === "unknown" ? "Not read yet" : link.state}{checksText(link.checks)}</span></li>
      ))}</ul>}
      {session.pendingApproval && <ApprovalCard client={client} session={session} approval={session.pendingApproval} />}
      {questions.length > 0 && <Questions client={client} questions={questions} />}
      {reply === null ? (
        <div className="actions">
          <button type="button" onClick={() => setReply("")}>Reply</button>
          <button type="button" onClick={() => onOpen(session.id)}>Open chat</button>
          <button type="button" disabled={busy} onClick={() => void run(async () => { if (isBusy(session)) await stop(); onWrongProject(card); })}>Wrong project</button>
          {session.turnId && <button type="button" disabled={busy || session.status === "stopping"} onClick={() => void run(stop)}>Stop</button>}
        </div>
      ) : (
        <form onSubmit={(event) => { event.preventDefault(); send(); }}>
          <textarea aria-label={`Reply to ${card.title}`} autoFocus rows={2} value={reply} onChange={(event) => setReply(event.target.value)} />
          <CommandHints text={reply} commands={oneChatCommands(true)} problem={problem} onPick={setReply} />
          <div className="actions"><button className="primary" disabled={busy || !text || problem !== null}>Send reply</button><button type="button" onClick={() => setReply(null)}>Cancel</button></div>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </article>
  );
}

async function readFeed(client: PhoneClient, projectIds: string[], signal: AbortSignal) {
  const items: GithubFeedItem[] = [], problems: GithubFeedProblem[] = [];
  for (let index = 0; index < projectIds.length; index += 20) {
    const page = await client.query({ type: "github.feed", projectIds: projectIds.slice(index, index + 20) }, signal);
    items.push(...page.items); problems.push(...page.problems);
  }
  return { items, problems, readAt: new Date().toISOString() };
}

/** Open pull requests, dependency updates and security alerts of every project. */
function Feed({ client, snapshot, onWork }: { client: PhoneClient; snapshot: Snapshot; onWork: ((item: GithubFeedItem) => void) | null }) {
  const ids = snapshot.projects.map((project) => project.id), { value, error, loading, reload } = useRead(ids.join(" "), (signal) => readFeed(client, ids, signal));
  const [text, setText] = useState(""), [kind, setKind] = useState<GithubFeedItem["kind"] | "all">("all"), [group, setGroup] = useState<GithubFeedGroup>("project"), [sort, setSort] = useState<"newest" | "oldest" | "severity">("newest");
  const name = (id: string) => snapshot.projects.find((project) => project.id === id)?.name ?? "Removed project";
  const groups = arrangeGithubFeed(value?.items ?? [], { group, sort, text, ...(kind === "all" ? {} : { kinds: [kind] }) });
  return (
    <section aria-label="GitHub inbox">
      <div className="filters">
        <input type="search" aria-label="Search GitHub" placeholder="Search" value={text} onChange={(event) => setText(event.target.value)} />
        <select aria-label="Show" value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}><option value="all">All</option>{Object.entries(KINDS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
        <select aria-label="Group by" value={group} onChange={(event) => setGroup(event.target.value as GithubFeedGroup)}><option value="project">Project</option><option value="kind">Kind</option><option value="none">No groups</option></select>
        <select aria-label="Sort by" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}><option value="newest">Newest</option><option value="oldest">Oldest</option><option value="severity">Severity</option></select>
        <IconButton icon="Refresh" label="Read GitHub again" disabled={loading} onClick={reload} />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {value && value.problems.length > 0 && <details><summary>{value.problems.length} {value.problems.length === 1 ? "list" : "lists"} could not be read</summary><ul>{value.problems.map((problem) => <li key={`${problem.projectId}:${problem.list}`}>{name(problem.projectId)}, {problem.list === "pulls" ? "pull requests" : "vulnerabilities"}: {problem.message}</li>)}</ul></details>}
      <p className="hint" role="status">{loading ? "Reading GitHub…" : value ? `Read ${when(value.readAt)}.` : ""}</p>
      {value && !loading && !groups.length && <p className="empty">{value.items.length ? "Nothing matches." : value.problems.length ? "Nothing else is open." : "Nothing is open."}</p>}
      {groups.map(({ key, items }) => (
        <section key={key}>
          {key && <h2>{group === "kind" ? KINDS[key as GithubFeedItem["kind"]] : name(key)}</h2>}
          <ul className="list">{items.map((item) => (
            <li key={item.url} className="card feed-item">
              <a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a>
              <p className="hint">{item.repository}#{item.number}{item.severity ? `, ${item.severity}` : ""}{item.draft ? ", draft" : ""}{item.author ? `, ${item.author}` : ""}, {when(item.updatedAt)}</p>
              {onWork && <button type="button" onClick={() => onWork(item)}>Work on it</button>}
            </li>
          ))}</ul>
        </section>
      ))}
    </section>
  );
}

/** D152. The computer's one chat: one place to write, a card for each task, a chat for each project and the GitHub inbox. It shows only while the mode is on there. */
export function OneChat({ client, snapshot, live, onOpen }: { client: PhoneClient; snapshot: Snapshot; live: boolean; onOpen: (sessionId: string) => void }) {
  const [view, setView] = useState<View>("chat"), [projectId, setProjectId] = useState<string | null>(null), [search, setSearch] = useState(""), [fill, setFill] = useState<Fill | null>(null);
  const all = useMemo(() => oneChatView(snapshot), [snapshot]), opening = useAction(), { run } = opening;
  const feed: Session | undefined = snapshot.sessions.find((session) => session.id === snapshot.oneChat.sessionId && !session.archivedAt);
  const missing = live && !feed;
  useEffect(() => { if (missing) void run(() => client.command({ type: "one_chat.open" })); }, [client, missing, run]);
  const count = all.entries.length + all.waiting.length;
  useLayoutEffect(() => { document.documentElement.scrollTop = view === "chat" ? document.documentElement.scrollHeight : 0; }, [view, projectId, count]);
  const write = (text: string) => { setView("chat"); setFill({ text }); };
  const wrongProject = (card: OneChatCard) => write(`"${card.title}" was the wrong project. The right one is `);
  const cards = (ids: readonly string[]) => ids.flatMap((id) => all.cards.filter((card) => card.sessionId === id)).map((card) => <TaskCard key={card.sessionId} client={client} snapshot={snapshot} card={card} onOpen={onOpen} onWrongProject={wrongProject} />);
  const title = (id: string) => snapshot.sessions.find((session) => session.id === id)?.title ?? "a deleted chat";
  const needsYou = all.cards.filter((card) => card.state === "needs_you").length, project = all.projects.find((candidate) => candidate.projectId === projectId);
  const projects = all.projects.filter((candidate) => candidate.name.toLowerCase().includes(search.trim().toLowerCase())), suggestions = oneChatSuggestions(snapshot);
  return <>
    <Tabs label="One chat views" selected={view} onSelect={(next) => { setView(next); setProjectId(null); }} tabs={[{ id: "chat", label: "Chat" }, { id: "projects", label: `Projects${needsYou ? ` (${needsYou})` : ""}`, spoken: needsYou ? `Projects, ${needsYou} need you` : "Projects" }, { id: "github", label: "GitHub" }]} />
    {view === "github" && <Feed client={client} snapshot={snapshot} onWork={feed ? (item) => write(`Work on ${item.title} (${item.url})`) : null} />}
    {view === "projects" && !projectId && <section aria-label="Project chats">
      <div className="filters"><input type="search" aria-label="Search projects" placeholder="Search projects" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
      {!projects.length && <p className="empty">{all.projects.length ? "Nothing matches." : "A project appears here once you ask for something in it."}</p>}
      <ul className="list">{projects.map((candidate) => (
        <li key={candidate.projectId}><button type="button" className="row" onClick={() => setProjectId(candidate.projectId)}>
          <span className={`dot ${DOTS[candidate.state]}`} aria-hidden="true" /><span className="title">{candidate.name}</span>
          <span className={candidate.state === "needs_you" ? "status attention" : "status"}>{STATES[candidate.state]}, {candidate.cards.length} {candidate.cards.length === 1 ? "task" : "tasks"}</span>
        </button></li>
      ))}</ul>
    </section>}
    {view === "projects" && projectId && <section aria-label={`${project?.name ?? "Project"} chat`}>
      <button type="button" className="link" onClick={() => setProjectId(null)}><Icon name="Back" /> All projects</button>
      <h2>{project?.name ?? "Removed project"}</h2>
      {project && cards(project.cards.map((card) => card.sessionId).reverse())}
    </section>}
    {view === "chat" && <>
      <section aria-label="Messages" className="one-chat-messages">
        {!count && <div className="empty"><h2>What should get done?</h2><p>Say it in your own words. Moguri finds the right project and starts there without asking.</p></div>}
        {all.entries.map((entry) => entry.kind === "user" ? <Sent key={entry.id} text={entry.text} names={entry.attachments.map(attachmentName)} note={when(entry.at)} />
          : entry.kind === "moguri" ? <div key={entry.id} className="message"><RichText text={entry.text} /></div>
          : entry.kind === "tasks" ? <div key={entry.id}>{cards(entry.sessionIds)}</div>
          : <p key={entry.id} className="hint" role="note">"{title(entry.overlap.earlierSessionId)}" and "{title(entry.overlap.laterSessionId)}" change the same files. The later one was told to adapt.</p>)}
        {all.waiting.map((item) => <Sent key={item.id} text={item.text} names={item.attachments.map(attachmentName)} note="Waiting" />)}
        {all.busy ? <p className="hint" role="status">Finding the right project…</p>
          : feed && ["failed", "partial"].includes(feed.status) && <p className="error" role="alert">{feed.lastError ?? "The last message was not handed over."}</p>}
      </section>
      {opening.error && <p className="error" role="alert">{opening.error} <button type="button" className="link" onClick={() => void run(() => client.command({ type: "one_chat.open" }))}>Try again</button></p>}
      {feed && <Composer key={feed.id} client={client} session={feed} fill={fill} options={null} oneChat={{ suggestions: suggestions.map((entry) => entry.text) }} />}
    </>}
  </>;
}

function Sent({ text, names, note }: { text: string; names: string[]; note: string }) {
  return (
    <div className="message user">
      {text && <p>{text}</p>}
      {names.length > 0 && <p className="sent-attachments">Attached: {names.join(", ")}</p>}
      <span className="hint">{note}</span>
    </div>
  );
}
