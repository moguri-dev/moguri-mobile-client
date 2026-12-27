import type { Snapshot } from "@moguri-dev/sdk";
import { useState } from "react";
import type { PhoneClient } from "../../gateway/client.ts";
import { useRead } from "../hooks.ts";
import { Icon, IconButton } from "../Icon.tsx";
import { PaneStatus } from "./PaneStatus.tsx";
import { Notes, ReviewDiff, ReviewRuns, StartReview, takesPrompts } from "./Review.tsx";
import { ownerKey, pullState, reviewBlocked, reviewNotes, reviewRuns, shortSha } from "./review.ts";

/**
 * The review agent and its notes on a pull request of a project, with or without a chat (protocol 146). The notes belong to the pull
 * request, so they stay apart from those of a chat that is linked to it, and can only be sent to a chat the computer names for them.
 */
export function PullRequestReview({ client, snapshot, projectId, number }: { client: PhoneClient; snapshot: Snapshot; projectId: string; number: number }) {
  const owner = { projectId, pullRequest: number }, notes = reviewNotes(snapshot, owner), runs = reviewRuns(snapshot, owner), [asking, setAsking] = useState(false);
  // The computer compares the notes with the pull request's current commit when they are read, and reports the result through the snapshot.
  const read = useRead(`${ownerKey(owner)}:review-notes`, (signal) => client.query({ type: "review.notes", ...owner }, signal)), pull = read.value?.pullRequest ?? null;
  const badge = pull && pullState(pull), blocked = pull && reviewBlocked(pull);
  const chats = (pull?.send.sessionIds ?? []).flatMap((id) => snapshot.sessions.find((session) => session.id === id && takesPrompts(session)) ?? []);
  return (
    <section className="review" aria-label={`Review of pull request ${number}`}>
      <div className="pane-bar"><h2>Review of pull request #{number}</h2><IconButton icon="Refresh" label={read.loading ? "Reading the pull request…" : "Read the pull request again"} className="link" disabled={read.loading} onClick={read.reload} /></div>
      <PaneStatus read={read} loading="Reading the pull request and its notes…" />
      {pull && badge && <>
        <p className="meta" aria-label="Pull request state"><span className="badge" data-tone={badge.tone}>{badge.label}</span>{pull.draft && <span className="badge" data-tone="draft">Draft</span>}{pull.fork && <span className="badge">Fork</span>}
          {pull.headRef && pull.baseRef && <> <code>{pull.headRef}</code> into <code>{pull.baseRef}</code></>}{pull.headSha && <> at <code>{shortSha(pull.headSha)}</code></>}</p>
        {pull.fork && <p className="hint">{pull.fork === "deleted" ? "It comes from a fork that no longer exists." : `It comes from the fork ${pull.fork}.`}</p>}
        {pull.diagnostic && <p className="error" role="alert">{pull.diagnostic}</p>}
      </>}
      <ReviewRuns client={client} runs={runs} snapshot={snapshot} empty="No review of this pull request yet." headSha={pull?.headSha ?? null}>
        {blocked ? <p className="hint">{blocked}</p> : <button type="button" className="primary" disabled={!pull} onClick={() => setAsking(true)}><Icon name="Review" /> Review this pull request</button>}
      </ReviewRuns>
      <Notes client={client} owner={owner} snapshot={snapshot} notes={notes} chats={chats} empty="No review notes. Run a review to get its findings here."
        unsent={pull && (pull.send.reason ?? "The chat of this pull request takes no prompts, so these notes cannot be sent.")} />
      {pull?.headSha && <ReviewDiff client={client} owner={owner} version={pull.headSha} notes={notes} />}
      {asking && <StartReview client={client} owner={owner} snapshot={snapshot} target="pull-request" onClose={() => setAsking(false)} onMoved={read.reload} />}
    </section>
  );
}
