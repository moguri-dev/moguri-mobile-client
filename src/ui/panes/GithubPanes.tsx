import { sessionPullRequestStates, sessionPullRequestUrls, type Session, type Snapshot } from "@moguri-dev/sdk";
import { useMemo, useState } from "react";
import type { PhoneClient } from "../../gateway/client.ts";
import { githubScope, SessionGithub } from "../../gateway/github.ts";
import { useAction, useRead } from "../hooks.ts";
import { RichText } from "../RichText.tsx";
import { Tabs } from "../Tabs.tsx";
import { FollowUp } from "./FollowUp.tsx";
import { GithubItems, Issue } from "./GithubItems.tsx";
import { PaneStatus } from "./PaneStatus.tsx";
import { LinkedPullRequest } from "./PullRequest.tsx";
import { Changes } from "./WorkspacePanes.tsx";

interface PaneProps { client: PhoneClient; session: Session; snapshot: Snapshot; onOpenSession: (id: string) => void }
const NO_GITHUB = "GitHub needs a session in a project on this computer. Remote host and sandbox sessions do not use this computer's GitHub account.";

/** One GitHub helper per session and workspace, so reads restart only when the scope really changes. */
function useSessionGithub(client: PhoneClient, session: Session): SessionGithub | null {
  const key = JSON.stringify(githubScope(session));
  return useMemo(() => { const scope = githubScope(session); return scope && new SessionGithub(client, scope); }, [client, key]);
}

/** Local changes and the session's pull requests, one at a time. */
export function CodeChange({ client, session, snapshot, onOpenSession }: PaneProps) {
  const github = useSessionGithub(client, session), urls = session.repositories ? [] : sessionPullRequestUrls(session, snapshot), states = sessionPullRequestStates(session, snapshot);
  const [chosen, setChosen] = useState<string | null>(null);
  const views = [...urls.map((url) => {
    const state = states.find((link) => link.url === url && !link.diagnostic && link.state !== "unknown");
    return { id: url, label: `PR #${/\/pull\/(\d+)/.exec(url)?.[1] ?? "?"}${state ? ` ${state.draft ? "draft" : state.state}` : ""}` };
  }), { id: "changes", label: "Local changes" }, ...(github && !session.repositories ? [{ id: "open", label: "Open or link" }] : [])];
  const view = views.some((entry) => entry.id === chosen) ? chosen! : views[0]!.id;
  return (
    <section aria-label="Code change">
      <Tabs className="tabs inner" label="Code change" tabs={views} selected={view} onSelect={setChosen} />
      {view === "changes" ? session.controls.env === "Sandbox" ? <p className="hint">Review a sandbox session's changes on your computer.</p> : <Changes client={client} session={session} />
        : !github ? <p className="hint">{NO_GITHUB}</p>
        : view === "open" ? <GithubItems github={github} session={session} snapshot={snapshot} kind="pull" onOpenSession={onOpenSession} />
        : <><LinkedPullRequest key={view} github={github} session={session} snapshot={snapshot} url={view} /><FollowUp key={`${view}:follow-up`} client={client} session={session} url={view} /></>}
    </section>
  );
}

/** The session's Kanban card or GitHub issue, and the project's issues to link or create. */
export function WorkItem({ client, session, snapshot, onOpenSession }: PaneProps) {
  const github = useSessionGithub(client, session), link = useAction();
  const card = snapshot.issues.find((issue) => issue.id === session.workItemId && issue.projectId === session.projectId);
  const cards = snapshot.issues.filter((issue) => issue.projectId === session.projectId && (!issue.archived || issue.id === card?.id)).sort((a, b) => a.number - b.number);
  const organize = (changes: { workItemId?: string | null; workItemUrl?: string | null }) => void link.run(() => client.command({ type: "session.organize", sessionId: session.id, changes, expectedRevision: session.revision }));
  return (
    <section aria-label="Work item">
      {cards.length > 0 && <label>Kanban card<select value={card?.id ?? ""} disabled={link.busy} onChange={(event) => organize(event.target.value ? { workItemId: event.target.value, workItemUrl: null } : { workItemId: null })}>
        <option value="">No card</option>{cards.map((issue) => <option key={issue.id} value={issue.id}>#{issue.number} {issue.title}{issue.archived ? " (archived)" : ""}</option>)}</select></label>}
      {card && <article className="card" aria-label={`Card ${card.number}`}><h2>{card.title} <span className="muted">#{card.number}</span></h2><RichText text={card.body || "No description."} /></article>}
      {link.error && <p className="error" role="alert">{link.error}</p>}
      {github && session.workItemUrl && <LinkedIssue github={github} session={session} url={session.workItemUrl} onUnlink={() => organize({ workItemUrl: null })} busy={link.busy} />}
      {github ? <GithubItems github={github} session={session} snapshot={snapshot} kind="issue" onOpenSession={onOpenSession} /> : <p className="hint">{NO_GITHUB}</p>}
    </section>
  );
}

function LinkedIssue({ github, session, url, onUnlink, busy }: { github: SessionGithub; session: Session; url: string; onUnlink: () => void; busy: boolean }) {
  const read = useRead(`${session.id}:${url}`, (signal) => github.linked(url, signal));
  return (
    <section className="card" aria-label="Linked issue">
      <PaneStatus read={read} loading="Reading the linked issue…" />
      {read.value && <Issue selection={read.value} />}
      <div className="actions"><button type="button" disabled={busy} onClick={onUnlink}>Unlink</button></div>
    </section>
  );
}
