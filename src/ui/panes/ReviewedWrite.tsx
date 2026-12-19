import type { GithubAction, GithubItem, GithubPreview } from "@moguri-dev/sdk";
import { useEffect, useRef, useState } from "react";
import type { SessionGithub } from "../../gateway/github.ts";

type After = (resource: GithubItem | null) => void | Promise<void>;
interface Pending { label: string; preview: GithubPreview; confirmed: string[]; after: After | undefined }
const message = (failure: unknown, fallback: string) => failure instanceof Error && failure.message ? failure.message : fallback;

/**
 * One Git or GitHub change at a time, as on the computer: read the exact review, let the user tick every confirmation, send it once and
 * follow it to its recorded result. `after` receives what GitHub returned, such as a new pull request.
 */
export function useReviewedWrite(github: SessionGithub, reload: () => void) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [notice, setNotice] = useState<string | null>(null);
  const start = async (label: string, action: GithubAction, after?: After) => {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null); setPending(null);
    try { setPending({ label, preview: await github.preview(action), confirmed: [], after }); }
    catch (failure) {
      console.error("Reviewing a GitHub change failed.", failure);
      setError(message(failure, "The change could not be reviewed. Nothing was sent."));
    } finally { setBusy(false); }
  };
  const confirm = async () => {
    if (!pending || busy) return;
    setBusy(true); setError(null);
    try {
      const { result } = await github.settle(await github.execute(pending.preview));
      setPending(null); setNotice(`${pending.label}: done.`);
      await pending.after?.(result?.resource ?? null);
      reload();
    } catch (failure) {
      console.error("A GitHub change did not finish.", failure);
      // The review is spent: sending it again could repeat a change that did go through.
      setPending(null); setError(message(failure, "The result is not known. Check it on GitHub before trying again."));
    } finally { setBusy(false); }
  };
  const tick = (text: string, on: boolean) => setPending((current) => current && { ...current, confirmed: on ? [...current.confirmed, text] : current.confirmed.filter((value) => value !== text) });
  return { pending, busy, error, notice, start, confirm, tick, cancel: () => setPending(null) };
}
export type ReviewedWrite = ReturnType<typeof useReviewedWrite>;

export function ReviewPanel({ write }: { write: ReviewedWrite }) {
  const { pending, busy, error, notice } = write, panel = useRef<HTMLElement>(null);
  useEffect(() => { if (pending) panel.current?.scrollIntoView?.({ block: "nearest" }); }, [pending?.preview.digest]);
  const review = pending?.preview.document, action = review?.action;
  return <>
    {busy && !pending && <p className="hint" role="status">Preparing the review…</p>}
    {pending && review && action && (
      <section ref={panel} className="card attention" aria-label="Review change">
        <h2>{pending.label}</h2>
        <p className="hint">{"repository" in action ? action.repository : "This session's checkout"}{"number" in action ? ` #${action.number}` : ""}{review.accountId ? ` as ${review.accountId.split(":")[0]}` : ""}</p>
        {review.warnings.map((warning) => <p key={warning} className="notice">{warning}</p>)}
        {review.confirmations.map((text) => (
          <label key={text} className="choice"><input type="checkbox" checked={pending.confirmed.includes(text)} disabled={busy} onChange={(event) => write.tick(text, event.target.checked)} /><span>{text}</span></label>
        ))}
        <div className="actions">
          <button type="button" className="primary" disabled={busy || review.confirmations.some((text) => !pending.confirmed.includes(text))} onClick={() => void write.confirm()}>{busy ? "Working…" : "Confirm"}</button>
          <button type="button" disabled={busy} onClick={write.cancel}>Cancel</button>
        </div>
      </section>
    )}
    {notice && <p className="hint" role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </>;
}
