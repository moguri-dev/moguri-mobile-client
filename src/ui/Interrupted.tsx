import { agentHarnessProduct, describeInterruption, type Session, type SessionInterruption, type Snapshot } from "@moguri-dev/sdk";
import { useState } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { useAction } from "./hooks.ts";
import { IconButton } from "./Icon.tsx";
import { continueAllAtReset, continueAllText, continuesByDefault, limitChoice, limitStopped, resetTime } from "./limits.ts";

/**
 * Work that a quit, a restart or a usage limit stopped. Continue asks the agent to pick it up and Dismiss drops the reminder. A chat
 * stopped at a usage limit also says when the limit resets and lets the user choose whether this chat continues by itself then.
 */
export function InterruptedNotice({ client, snapshot, session, interruption }: { client: PhoneClient; snapshot: Snapshot; session: Session; interruption: SessionInterruption }) {
  const { busy, error, run } = useAction();
  const { limit } = interruption;
  return (
    <section className="card attention interrupted" aria-label={limit ? "Usage limit" : "Interrupted work"}>
      <header>
        <h2>{limit ? `${agentHarnessProduct(limit.harness)} usage limit` : "Interrupted work"}</h2>
        <IconButton icon="Close" label="Dismiss" className="link" disabled={busy} onClick={() => void run(() => client.command({ type: "session.interruption.dismiss", sessionId: session.id }))} />
      </header>
      <p>{describeInterruption(interruption, continuesByDefault(snapshot))}. Continue asks the agent to check where it left off first.</p>
      {limit && <LimitReset client={client} snapshot={snapshot} session={session} limit={limit} disabled={busy} />}
      <div className="actions"><button type="button" className="primary" disabled={busy} onClick={() => void run(() => client.command({ type: "session.continue", sessionId: session.id }))}>Continue</button></div>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

/** When the limit resets, this chat's own choice to continue then, and the same choice for every chat a limit stopped. */
function LimitReset({ client, snapshot, session, limit, disabled }: { client: PhoneClient; snapshot: Snapshot; session: Session; limit: NonNullable<SessionInterruption["limit"]>; disabled: boolean }) {
  const { busy, error, run } = useAction(), choice = limitChoice(snapshot, limit);
  const set = (automatic: boolean) => void run(() => client.command({ type: "session.limit.continue_at_reset", sessionId: session.id, automatic }));
  return <>
    <dl className="facts" aria-label="Limit reset">
      <div><dt>Resets</dt><dd>{choice.resetsAt ? <time dateTime={choice.resetsAt}>{resetTime(choice.resetsAt)}</time> : "No reset time was reported"}</dd></div>
      {choice.resumeAt && choice.resumeAt !== choice.resetsAt && <div><dt>Can continue</dt><dd><time dateTime={choice.resumeAt}>{resetTime(choice.resumeAt)}</time></dd></div>}
    </dl>
    <label className="choice">
      <input type="checkbox" checked={choice.automatic} disabled={disabled || busy || choice.refusal !== null} onChange={(event) => set(event.target.checked)} />
      Continue automatically at reset
    </label>
    {choice.refusal && <p className="hint">{choice.refusal}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    <ContinueAll client={client} snapshot={snapshot} />
  </>;
}

/** Turns continue at reset on for every chat a usage limit stopped. Shown only while a chat could be changed, or to say what the last tap did. */
export function ContinueAll({ client, snapshot }: { client: PhoneClient; snapshot: Snapshot }) {
  const { busy, run } = useAction(), [done, setDone] = useState<string | null>(null);
  const { canContinue } = limitStopped(snapshot);
  if (!canContinue.length && !done) return null;
  return (
    <div className="continue-all">
      {canContinue.length > 0 && <button type="button" disabled={busy} onClick={() => void run(async () => setDone(continueAllText(await continueAllAtReset(client, snapshot))))}>
        Continue all at reset ({canContinue.length})</button>}
      {done && <p className="hint" role="status">{done}</p>}
    </div>
  );
}
