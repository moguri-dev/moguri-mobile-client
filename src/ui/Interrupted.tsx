import { agentHarnessProduct, describeInterruption, limitAlternatives, type LimitAccountAlternative, type LimitModelAlternative, type Session, type SessionInterruption, type Snapshot } from "@moguri-dev/sdk";
import { useRef, useState } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { useAction } from "./hooks.ts";
import { freshness } from "./Accounts.tsx";
import { IconButton } from "./Icon.tsx";
import { Sheet } from "./Sheet.tsx";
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
      {limit && <Alternatives client={client} snapshot={snapshot} session={session} />}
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

type Alternative = LimitAccountAlternative | LimitModelAlternative;
const named = (alternative: Alternative) => alternative.kind === "account" ? alternative.label : alternative.name;

/**
 * Other accounts of the same harness and other models a limit-stopped chat can continue on, as the computer lists them, each with the
 * reason when it is not offered. Nothing here is picked by itself: a tap opens a question, and only its answer sends the switch.
 */
function Alternatives({ client, snapshot, session }: { client: PhoneClient; snapshot: Snapshot; session: Session }) {
  const [asking, setAsking] = useState<Alternative | null>(null);
  // A computer older than protocol 144 lists no accounts; other models are then still offered by the computer's own rules.
  const found = snapshot.harnessAccounts ? limitAlternatives(snapshot, session) : null;
  if (!found) return null;
  const product = agentHarnessProduct(found.harness), models = found.models.filter((model) => model.offered), refused = found.models.length - models.length;
  return (
    <section className="alternatives" aria-label="Continue on something else">
      <h3>Continue now on another account</h3>
      <ul className="list" aria-label={`Other ${product} accounts`}>
        {found.accounts.map((account) => (
          <li key={account.accountId}>
            {account.offered ? <button type="button" className="row" onClick={() => setAsking(account)}><span className="title">{account.label}</span><span className="status">{freshness(account.checkedAt, null)}</span></button>
              : <p className="refused"><strong>{account.label}</strong> <span className="meta">{account.reason}</span></p>}
          </li>
        ))}
      </ul>
      {found.accountsNote && <p className="hint">{found.accountsNote}</p>}
      {found.models.length > 0 && <details>
        <summary>Or on another model ({models.length})</summary>
        <ul className="list" aria-label="Other models">
          {models.map((model) => <li key={model.modelId}><button type="button" className="row" onClick={() => setAsking(model)}><span className="title">{model.name}</span></button></li>)}
        </ul>
        {refused > 0 && <p className="hint">{refused} other {refused === 1 ? "model is" : "models are"} not offered, for example {found.models.find((model) => !model.offered)?.name}: {found.models.find((model) => !model.offered)?.reason}</p>}
      </details>}
      {asking && <Switch client={client} session={session} product={product} alternative={asking} onClose={() => setAsking(null)} />}
    </section>
  );
}

/** The question before a switch. An account is selected for every new turn of that harness in the profile, so the sheet says so. */
function Switch({ client, session, product, alternative, onClose }: { client: PhoneClient; session: Session; product: string; alternative: Alternative; onClose: () => void }) {
  const { busy, error, run } = useAction(), cancel = useRef<HTMLButtonElement>(null);
  const send = () => void run(() => client.command({ type: "session.limit.switch", sessionId: session.id,
    alternative: alternative.kind === "account" ? { kind: "account", accountId: alternative.accountId } : { kind: "model", modelId: alternative.modelId } })).then((done) => { if (done) onClose(); });
  return (
    <Sheet label={`Continue on ${named(alternative)}?`} onClose={() => { if (!busy) onClose(); }} focus={cancel}>
      <p>{alternative.kind === "account"
        ? `This continues the chat on your ${product} account ${alternative.label} and selects that account for every new ${product} turn in this profile, as selecting it on your computer does. Its usage counts against that account.`
        : `This changes this chat's model to ${alternative.name} and continues. No account is selected.`}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button ref={cancel} type="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="primary" disabled={busy} onClick={send}>Continue on {named(alternative)}</button>
      </div>
    </Sheet>
  );
}
