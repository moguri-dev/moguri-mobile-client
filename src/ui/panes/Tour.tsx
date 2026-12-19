import { agentHarnessOf, effectivePrTourPrompt, prTourSnippet, prTourStatus, prTourWorkflowPrompt, type GithubItem, type PrTourSnippet, type Session, type Snapshot } from "@moguri-dev/sdk";
import type { GithubSelection, SessionGithub } from "../../gateway/github.ts";
import { useAction } from "../hooks.ts";
import { DiffLine, FilePath } from "./Diff.tsx";

/** Why this session cannot write a tour, or null when it can. The same rules as on the computer. */
function unavailable(session: Session, item: GithubItem): string | null {
  if (!item.url || !item.number || !item.headSha) return "This pull request has no verified commit, so no tour can be requested.";
  if (session.status === "archived") return "This session is archived.";
  if (session.kind !== "agent") return "Tours run in a regular agent session.";
  if (!session.controls.modelId) return "Choose a model for this session on your computer first.";
  if (agentHarnessOf(session.controls.modelId)) return "This session's agent runs its own tools, so a tour cannot be kept read-only. Choose a Moguri model on your computer.";
  return session.controls.env === "Local" ? null : "Tours run only in sessions on this computer.";
}

/** The guided tour the session's agent writes in a read-only turn. It is read from the conversation, never stored on the phone. */
export function Tour({ github, session, snapshot, selection, files }: { github: SessionGithub; session: Session; snapshot: Snapshot; selection: GithubSelection; files: readonly GithubItem[] | null }) {
  const { url, number, headSha: head, changedFiles } = selection.item, action = useAction();
  const status = url ? prTourStatus(session, url) : null, ready = status?.tour ?? null, tour = ready?.tour;
  const outdated = Boolean(tour && tour.headSha !== head), blocked = unavailable(session, selection.item);
  const configuration = snapshot.projectConfigurations.find((entry) => entry.projectId === session.projectId)?.values ?? null;
  const request = () => void action.run(async () => {
    if (!url || !number || !head) return;
    const prompt = prTourWorkflowPrompt({ url, number, headSha: head, ...(changedFiles === undefined ? {} : { changedFiles }), prompt: effectivePrTourPrompt(snapshot.settings.values, configuration) });
    await github.client.command({ type: "workflow.start", sessionId: session.id, kind: "pr-tour", prompt });
  });
  return (
    <section aria-label="Pull request tour">
      {status?.pending ? <p role="status">{status.pending.kind === "queued" ? "The tour is queued in this session." : status.pending.waiting ? "The agent is waiting for you in the chat." : "The agent is writing the tour."}</p> :
        <div className="actions"><button type="button" className={tour ? "" : "primary"} disabled={action.busy || blocked !== null} onClick={request}>{tour ? "Write it again" : "Write a tour"}</button></div>}
      {blocked ? <p className="hint">{blocked}</p> : !tour && !status?.pending && <p className="hint">This session's agent reads the pull request and explains what changed, how risky it is and what to review first. It cannot change anything.</p>}
      {status?.latest?.kind === "failed" && !status.pending && <p className="error" role="alert">The last tour did not work. {status.latest.error}</p>}
      {action.error && <p className="error" role="alert">{action.error}</p>}
      {outdated && <p className="notice">The pull request changed since this tour was written, so its code is hidden.</p>}
      {tour && <>
        <p className="meta">Risk {tour.risk}, impact {tour.impact}, attention {tour.attention}</p>
        <p>{tour.overview}</p>
        {tour.steps.map((step, index) => (
          <section key={index} className="card" aria-label={step.title}>
            <h2>{index + 1}. {step.title}</h2>
            <p>{step.summary}</p>
            {!outdated && step.snippets.map((snippet, position) => <Snippet key={position} snippet={snippet} files={files} />)}
          </section>
        ))}
        {tour.edges.length > 0 && <><h2>How the changes fit together</h2>
          <ul>{tour.edges.map((edge, index) => <li key={index}>{tour.steps[edge.from - 1]?.title ?? edge.from} <span className="muted">{edge.label}</span> {tour.steps[edge.to - 1]?.title ?? edge.to}</li>)}</ul></>}
        <p className="hint">The agent wrote this tour. Check the code yourself.</p>
      </>}
    </section>
  );
}

function Snippet({ snippet, files }: { snippet: PrTourSnippet; files: readonly GithubItem[] | null }) {
  const file = files?.find((entry) => entry.path === snippet.path), view = file?.patch ? prTourSnippet(file.patch, snippet.startLine, snippet.endLine) : null;
  return (
    <figure className="snippet">
      <figcaption><FilePath path={snippet.path} /></figcaption>
      {snippet.note && <p className="hint">{snippet.note}</p>}
      {view?.found ? <div className="diff">{view.lines.map((line, index) => <DiffLine key={index} row={line.kind === "gap" ? { kind: "hunk", text: "" } : { ...line, kind: line.kind }} />)}</div>
        : files && <p className="hint">These lines are not in this pull request's diff.</p>}
    </figure>
  );
}
