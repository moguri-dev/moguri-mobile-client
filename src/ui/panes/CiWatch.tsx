import { githubCiOperationMatches, type GithubPreview, type Session, type Snapshot } from "@moguri-dev/sdk";
import { useState } from "react";
import type { GithubSelection, SessionGithub } from "../../gateway/github.ts";
import { useAction } from "../hooks.ts";

const WATCH_MS = 30 * 60_000, POLL_MS = 15_000;

/** Follows CI on this exact commit from the computer, so the phone can be put away and told about the result. */
export function CiWatch({ github, session, snapshot, selection, writable, onSettled }: {
  github: SessionGithub; session: Session; snapshot: Snapshot; selection: GithubSelection; writable: boolean; onSettled: () => void;
}) {
  const { repository, account, number } = selection.source, { accountId } = selection.context, head = selection.item.headSha;
  const [review, setReview] = useState<GithubPreview | null>(null), [confirmed, setConfirmed] = useState<string[]>([]);
  const action = useAction();
  const watch = snapshot.githubOperations.findLast((operation) => operation.ci?.target.headSha === head && githubCiOperationMatches(operation, { repository, accountId, number }, selection.binding));
  if (!head) return null;
  const prepare = () => action.run(async () => {
    setConfirmed([]);
    setReview(await github.preview({ kind: "github.ci.watch", repository, account, accountId, prNumber: number, headSha: head, timeoutMs: WATCH_MS, pollMs: POLL_MS }));
  });
  const start = (preview: GithubPreview) => action.run(async () => { setReview(null); await github.execute(preview); });
  return (
    <section className="card" aria-label="Watch CI">
      <h2>Watch CI</h2>
      {watch?.status === "running" ? <>
        <p role="status">Watching {head.slice(0, 7)}: {watch.ci?.state ?? "starting"}.</p>
        <button type="button" disabled={action.busy || watch.cancelRequested} onClick={() => void action.run(() => github.cancel(watch))}>Stop watching</button>
      </> : <>
        <p className="hint">{watch ? `Last watch of ${head.slice(0, 7)}: ${watch.status === "completed" && watch.ci?.state || watch.status}.` : "Your computer follows the checks of this commit for up to 30 minutes and notifies you."}</p>
        {!review && <div className="actions"><button type="button" disabled={action.busy || !writable || session.status === "archived"} onClick={() => void prepare()}>Watch this commit</button>
          {watch && <button type="button" onClick={onSettled}>Refresh checks</button>}</div>}
      </>}
      {review && <>
        {review.document.confirmations.map((text) => <label key={text} className="choice"><input type="checkbox" checked={confirmed.includes(text)}
          onChange={(event) => setConfirmed((values) => event.target.checked ? [...values, text] : values.filter((value) => value !== text))} /><span>{text}</span></label>)}
        <div className="actions"><button type="button" className="primary" disabled={action.busy || review.document.confirmations.some((text) => !confirmed.includes(text))} onClick={() => void start(review)}>Start watching</button>
          <button type="button" onClick={() => setReview(null)}>Cancel</button></div>
      </>}
      {action.error && <p className="error" role="alert">{action.error}</p>}
    </section>
  );
}
