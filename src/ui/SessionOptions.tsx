import { BUDGET_WARNING, ClientError, envLabel, kupoModes, type Controls, type Env, type KupoMode, type Session, type Snapshot, type ThinkingEffort } from "@moguri-dev/sdk";
import { useState } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { budgetLabel, choicesFor, effortLabel, envChoices, losesModel, parseBudget, windowLabel, withBudget, withEffort, withEnv, withKupoMode, withModel, withUltracode, withWindow, type KupoRouting } from "./controls.ts";
import { useAction, useRead } from "./hooks.ts";
import { isBusy, isKupo, kupoDecisionModel, sessionOptions } from "./model.ts";
import { ModelPicker } from "./ModelPicker.tsx";
import { Options } from "./Options.tsx";
import { Sheet } from "./Sheet.tsx";

/** The named values of a session's options, for the compact line that opens the pickers. */
export function optionRows(snapshot: Pick<Snapshot, "provider">, controls: Controls): [name: string, value: string][] {
  const { model, effort, env } = sessionOptions(snapshot, controls), window = controls.modelOptions?.contextWindow;
  return [["Model", model], ["Effort", effort], ["Runs on", env], ...(window ? [["Context window", windowLabel(window)] as [string, string]] : []),
    ...(controls.ultracode ? [["Ultracode", "On"] as [string, string]] : []),
    ...(controls.budget?.kind === "limited" ? [["Budget", budgetLabel(controls.budget)] as [string, string]] : [])];
}

/** Why a new session that selects Kupo has no routing or context window to choose yet. */
export const NEW_SESSION_KUPO_NOTE = "Kupo starts with Balanced routing. Change its routing and context window in the session's options once it exists, where your computer says what is ready.";

/** The compact line of a session's options with the button that opens their pickers. */
export function OptionsLine({ label, rows, onChange }: { label: string; rows: readonly (readonly [string, string])[]; onChange: () => void }) {
  return (
    <div className="options-line">
      <Options label={label} rows={rows} />
      <button type="button" className="link" aria-label="Change session options" aria-haspopup="dialog" onClick={onChange}>Change</button>
    </div>
  );
}

/**
 * Pickers for what a phone may choose: model, effort, context window, Ultracode, Kupo routing, Env and budget. Every choice is reported through
 * `onChange` as the whole controls; what is shown is always `controls`, so a refused choice leaves the pickers on the true values.
 * Autonomy, automatic approvals and verbosity have no control here.
 */
export function OptionsSheet({ snapshot, controls, routing, kupoNote, busy, error, locked, onChange, onClose }: {
  snapshot: Snapshot; controls: Controls;
  /** Kupo's own choices for a session that selected it, or null while they are unknown. */
  routing: KupoRouting | null;
  /** Why Kupo's routing and window cannot be chosen right now. */
  kupoNote: string | null;
  busy: boolean; error: string | null;
  /** Why nothing can be changed right now, such as a running turn. */
  locked: string | null;
  onChange: (controls: Controls) => void; onClose: () => void;
}) {
  const choices = choicesFor(snapshot, controls, routing), envs = envChoices(snapshot), off = busy || locked !== null;
  const { model: modelName, effort: effortName } = sessionOptions(snapshot, controls);
  const chooseEnv = (env: Env) => {
    if (losesModel(snapshot, controls, env) && !confirm(`${modelName} is not offered on ${envLabel(env)}. Switch and clear the model? You then pick one that runs there.`)) return;
    onChange(withEnv(snapshot, controls, env));
  };
  const decisionModel = kupoDecisionModel(snapshot, controls);
  const window = controls.modelOptions?.contextWindow, effort = controls.modelOptions?.thinkingEffort;
  return (
    <Sheet label="Session options" onClose={onClose}>
      {locked && <p className="notice" role="status">{locked}</p>}
      <ModelPicker snapshot={snapshot} models={choices.models} selected={choices.model} disabled={off} onPick={(picked) => onChange(withModel(controls, picked))}
        none={controls.modelId ? `${modelName} (not available here)` : "Not selected"} />
      {!choices.models.length && <p className="hint">Your computer offers no model for {envLabel(controls.env)}. Sign in to a provider or enable a model there.</p>}
      {choices.efforts.length > 0 ? (
        <label>Effort
          <select aria-label="Effort" value={effort && choices.efforts.includes(effort) ? effort : ""} disabled={off} onChange={(event) => onChange(withEffort(controls, (event.target.value || null) as ThinkingEffort | null))}>
            <option value="">Model default</option>
            {choices.efforts.map((value) => <option key={value} value={value}>{effortLabel(value)}</option>)}
          </select>
        </label>
      ) : <p className="fixed-option"><span>Effort</span> {effortName}</p>}
      {choices.model?.ultracode && <>
        <label className="choice"><input type="checkbox" checked={controls.ultracode === true} disabled={off} onChange={(event) => onChange(withUltracode(controls, event.target.checked))} />Ultracode</label>
        <p className="hint">Claude Code plans a workflow of subagents for each larger task. It uses more of your plan, so a usage limit is reached sooner. It needs Claude Code 2.1.284 or later on your computer.</p>
      </>}
      {choices.kupo && choices.modes.length > 0 && (
        <label>Kupo routing
          <select aria-label="Kupo routing" value={controls.kupoMode && choices.modes.includes(controls.kupoMode) ? controls.kupoMode : ""} disabled={off} onChange={(event) => { if (event.target.value) onChange(withKupoMode(controls, event.target.value as KupoMode)); }}>
            {!(controls.kupoMode && choices.modes.includes(controls.kupoMode)) && <option value="">{controls.kupoMode ? `${kupoModes.find((mode) => mode.id === controls.kupoMode)?.name ?? controls.kupoMode} (not available now)` : "Not chosen"}</option>}
            {kupoModes.filter((mode) => choices.modes.includes(mode.id)).map((mode) => <option key={mode.id} value={mode.id}>{mode.name}</option>)}
          </select>
        </label>
      )}
      {decisionModel && <>
        <p className="fixed-option"><span>Kupo decision model</span> {decisionModel}</p>
        <p className="hint">It picks how Kupo routes each prompt. Change it on your computer.</p>
      </>}
      {choices.windows.length > 0 && (
        <label>Context window
          <select aria-label="Context window" value={window && choices.windows.includes(window) ? String(window) : ""} disabled={off} onChange={(event) => onChange(withWindow(controls, event.target.value ? Number(event.target.value) : null))}>
            <option value="">Model default</option>
            {choices.windows.map((value) => <option key={value} value={value}>{windowLabel(value)}</option>)}
          </select>
        </label>
      )}
      {choices.kupo && kupoNote && <p className="hint">{kupoNote}</p>}
      <label>Runs on
        <select aria-label="Runs on" value={controls.env} disabled={off} onChange={(event) => { const picked = envs.find((entry) => entry.env === event.target.value); if (picked?.ready) chooseEnv(picked.env); }}>
          {!envs.some((entry) => entry.env === controls.env) && <option value={controls.env}>{envLabel(controls.env)} (no longer allowed)</option>}
          {envs.map((entry) => <option key={entry.env} value={entry.env} disabled={!entry.ready}>{entry.ready ? entry.label : `${entry.label} (not ready: ${entry.reason})`}</option>)}
        </select>
      </label>
      <BudgetPicker key={JSON.stringify(controls.budget)} budget={controls.budget} disabled={off} onChange={(budget) => onChange(withBudget(controls, budget))} />
      {busy && <p className="hint" role="status">Saving…</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="hint">Autonomy, approvals and verbosity are set on your computer.</p>
      <div className="actions"><button type="button" className="primary" onClick={onClose}>Done</button></div>
    </Sheet>
  );
}

/** No limit, or a token and USD limit for this session. Typed amounts are sent only with Set limit, never while typing. */
function BudgetPicker({ budget, disabled, onChange }: { budget: Controls["budget"]; disabled: boolean; onChange: (budget: Controls["budget"]) => void }) {
  const limited = budget?.kind === "limited";
  const [open, setOpen] = useState(limited), [tokens, setTokens] = useState(limited && budget.tokens !== undefined ? String(budget.tokens) : ""), [usd, setUsd] = useState(limited && budget.usd !== undefined ? String(budget.usd) : "");
  const [error, setError] = useState<string | null>(null);
  const set = () => { const parsed = parseBudget(tokens, usd); setError(parsed.error); if (parsed.budget) onChange(parsed.budget); };
  return (
    <fieldset className="budget">
      <label>Budget
        <select aria-label="Budget" value={open ? "limited" : "unlimited"} disabled={disabled} onChange={(event) => {
          const wanted = event.target.value === "limited";
          setOpen(wanted); setError(null);
          if (!wanted && limited) onChange({ kind: "unlimited" });
        }}>
          <option value="unlimited">No session limit</option>
          <option value="limited">Limit this session</option>
        </select>
      </label>
      {open && <>
        <div className="pair-fields">
          <label>Tokens<input aria-label="Token limit" inputMode="numeric" autoComplete="off" placeholder="No token limit" value={tokens} disabled={disabled} onChange={(event) => setTokens(event.target.value)} /></label>
          <label>USD<input aria-label="USD limit" inputMode="decimal" autoComplete="off" placeholder="No USD limit" value={usd} disabled={disabled} onChange={(event) => setUsd(event.target.value)} /></label>
        </div>
        <div className="actions"><button type="button" disabled={disabled} onClick={set}>Set limit</button></div>
        {error && <p className="error" role="alert">{error}</p>}
        <p className="hint">{limited ? `Now: ${budgetLabel(budget)}. ` : ""}Counted from estimates, not from your provider's bill. {BUDGET_WARNING} The budgets set on your computer still apply.</p>
      </>}
    </fieldset>
  );
}

/**
 * A session's options with their pickers. Each choice is sent at once as `session.configure` with the whole controls at the session's
 * revision, and what is shown always comes from the snapshot, so a refused choice leaves the screen on what the session really runs with.
 * The phone never asks the computer to remember the model for new chats.
 */
export function SessionControls({ client, snapshot, session }: { client: PhoneClient; snapshot: Snapshot; session: Session }) {
  const [open, setOpen] = useState(false), { busy, error, run } = useAction();
  const { controls } = session, kupo = isKupo(snapshot, controls.modelId);
  // The computer decides how Kupo routes unless its workflow is automatic; only then are there routings to choose from.
  const automatic = snapshot.settings.values.kupo?.workflow === "auto";
  const routing = useRead(`${session.id}:${session.revision}:routing`, open && kupo ? async (signal): Promise<KupoRouting> => {
    const [{ report }, { modes }] = await Promise.all([client.query({ type: "routing.options", sessionId: session.id }, signal),
      automatic ? client.query({ type: "routing.modes", sessionId: session.id }, signal) : Promise.resolve({ modes: [] })]);
    return { options: report, modes };
  } : null);
  const change = (next: Controls) => void run(async () => {
    const configure = (expectedRevision: number) => client.command({ type: "session.configure", sessionId: session.id, expectedRevision, controls: next });
    try {
      await configure(session.revision);
    } catch (failure) {
      // What the session runs with may have changed elsewhere; read it again so the pickers show it.
      await client.refreshNow().catch((refreshFailure: unknown) => console.error("Reading the session again after a refused change failed.", refreshFailure));
      const fresh = client.getState().snapshot?.sessions.find((entry) => entry.id === session.id);
      // A newer revision with the very same options was another change, such as a saved draft: the choice still applies to what was on screen.
      const unrelated = failure instanceof ClientError && failure.code === "revision_conflict" && fresh && fresh.revision !== session.revision && JSON.stringify(fresh.controls) === JSON.stringify(controls);
      if (!unrelated) throw failure;
      await configure(fresh.revision);
    }
  });
  const kupoNote = !kupo ? null : routing.loading ? "Reading what Kupo can use on your computer…" : routing.error ? `Kupo's choices could not be read: ${routing.error}`
    : routing.value && !routing.value.options.available ? routing.value.options.diagnostic ?? "Kupo has no model it can use right now."
      : !automatic ? "Kupo follows the routing policy set on your computer." : null;
  return (
    <>
      <OptionsLine label="Session options" rows={optionRows(snapshot, controls)} onChange={() => setOpen(true)} />
      {open && <OptionsSheet snapshot={snapshot} controls={controls} routing={routing.value} kupoNote={kupoNote} busy={busy} error={error}
        locked={isBusy(session) ? "The session is working. Stop it or wait for it to finish, then change its options." : null} onChange={change} onClose={() => setOpen(false)} />}
    </>
  );
}
