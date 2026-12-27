import { claudeAgentPinnedModel, envLabel, fallbackUnavailableDefaultModel, isAgentHarnessModel, modelContextWindows, modelsForEnv, PHONE_CONTROL_KEYS, resolveControls, selectModelControls, type ControlDefaults, type Controls, type Env, type KupoMode, type KupoModeAvailability, type KupoOptionsReport, type ModelInfo, type Snapshot, type ThinkingEffort } from "@moguri-dev/sdk";

/**
 * The session options a phone may choose: model, effort, context window, Ultracode, Kupo mode, Env and budget. Autonomy, automatic approvals and
 * verbosity are locked: every function here copies them from the controls it is given and none takes them as input.
 */
export type Budget = Controls["budget"];
/** What the `routing.options` and `routing.modes` reads say about a session that selected Kupo. */
export interface KupoRouting { options: KupoOptionsReport; modes: readonly KupoModeAvailability[] }
export interface Choices {
  /** The models a session in this Env can select. Disabled and unavailable ones are not in the snapshot's list at all. */
  models: ModelInfo[];
  /** The selected model, or null when none is selected or the computer no longer offers it. */
  model: ModelInfo | null;
  kupo: boolean;
  efforts: ThinkingEffort[];
  windows: number[];
  modes: KupoMode[];
}

/**
 * Every choice comes from the snapshot or, for Kupo, from its routing reads. Nothing is offered that neither of them lists. Kupo chooses
 * the effort for each of its roles and an agent harness uses its own settings, so neither has an effort to pick, as on the computer.
 */
export function choicesFor(snapshot: Pick<Snapshot, "provider">, controls: Controls, routing: KupoRouting | null): Choices {
  const models = modelsForEnv(snapshot.provider.models, controls.env), model = models.find((entry) => entry.id === controls.modelId) ?? null;
  if (model?.synthetic) {
    const known = routing?.options.available ? routing : null;
    return { models, model, kupo: true, efforts: [], windows: known?.options.windows.values ?? [], modes: known?.modes.filter((mode) => mode.available).map((mode) => mode.mode) ?? [] };
  }
  const own = model !== null && !isAgentHarnessModel(model);
  return { models, model, kupo: false, efforts: own ? model.thinkingLevels ?? [] : [], windows: own ? contextWindows(model) : [], modes: [] };
}
function contextWindows(model: ModelInfo): number[] {
  try { return modelContextWindows(model).values; } catch (failure) {
    console.error("A model's context windows could not be read, so none is offered.", failure);
    return [];
  }
}

export interface EnvChoice { env: Env; label: string; ready: boolean; reason: string }
/** The Envs the computer's policy allows. One that is not ready is listed with the reason, and cannot be chosen. */
export const envChoices = (snapshot: Pick<Snapshot, "policy" | "capabilities">): EnvChoice[] => snapshot.policy.allowedEnvs.map((env) => {
  const capability = snapshot.capabilities.find((entry) => entry.env === env);
  return { env, label: envLabel(env), ready: capability?.ready ?? false, reason: capability?.ready ? "" : capability?.reason || "Not set up on your computer." };
});

const withOptions = (controls: Controls, change: { thinkingEffort?: ThinkingEffort | null; contextWindow?: number | null }): Controls => {
  const { modelOptions, ...rest } = controls, next = { ...modelOptions };
  if (change.thinkingEffort !== undefined) { if (change.thinkingEffort === null) delete next.thinkingEffort; else next.thinkingEffort = change.thinkingEffort; }
  if (change.contextWindow !== undefined) { if (change.contextWindow === null) delete next.contextWindow; else next.contextWindow = change.contextWindow; }
  return { ...rest, ...(Object.keys(next).length ? { modelOptions: next } : {}) };
};

/** Another model keeps the preferred effort where it supports it, as on the computer. The context window belonged to the old model. */
export const withModel = (controls: Controls, model: ModelInfo | null): Controls => selectModelControls(controls, model);
/** An effort chosen by hand replaces the preferred one; null is the model's default. */
export function withEffort(controls: Controls, effort: ThinkingEffort | null): Controls {
  const { preferredThinkingEffort: _preferred, ...rest } = controls;
  return withOptions(rest, { thinkingEffort: effort });
}
export const withWindow = (controls: Controls, contextWindow: number | null): Controls => withOptions(controls, { contextWindow });
export const withBudget = (controls: Controls, budget: Budget): Controls => ({ ...controls, budget });
/** Ultracode for a Claude Agent model. Off is said outright, so a default that turns it on does not come back. */
export const withUltracode = (controls: Controls, ultracode: boolean): Controls => ({ ...controls, ultracode });
export const withKupoMode = (controls: Controls, kupoMode: KupoMode): Controls => ({ ...controls, kupoMode });
/** A model the new Env does not offer is cleared, never replaced: the user picks one that runs there. */
export function withEnv(snapshot: Pick<Snapshot, "provider">, controls: Controls, env: Env): Controls {
  const moved = { ...controls, env };
  return controls.modelId === null || modelsForEnv(snapshot.provider.models, env).some((model) => model.id === controls.modelId) ? moved : withModel(moved, null);
}
/** True when choosing `env` would leave the session without its model. */
export const losesModel = (snapshot: Pick<Snapshot, "provider">, controls: Controls, env: Env): boolean => withEnv(snapshot, controls, env).modelId !== controls.modelId;

/** What a new session gets from the defaults set on the computer, resolved from the same layers as the service does when it creates one. */
export function startupControls(snapshot: Snapshot, projectId: string | null): Controls {
  const { settings } = snapshot, configuration = snapshot.projectConfigurations.find((entry) => entry.projectId === projectId) ?? null;
  const resolved = resolveControls([
    { source: "global", values: settings.values.startup.global }, { source: "profile", values: settings.values.startup.profile },
    { source: "project", values: configuration?.values.defaults ?? {} },
  ], { settingsRevision: settings.revision, projectRevision: configuration?.revision ?? null }, snapshot.lastModelSelection);
  // A saved default the computer no longer offers falls back to the model of the latest chat. Before the catalogue arrives, nothing is known to be gone.
  const offered = new Set(snapshot.provider.models.map((model) => model.id)), older = new Set(snapshot.provider.models.filter((model) => model.older).map((model) => model.id));
  return (snapshot.provider.catalogue ? fallbackUnavailableDefaultModel(resolved, (modelId) => isAgentHarnessModel({ id: modelId }) || offered.has(modelId),
    // An older version picked for one chat never becomes the model of new ones.
    snapshot.sessions.filter((session) => session.kind === "agent" && !claudeAgentPinnedModel(session.controls.modelId) && !older.has(session.controls.modelId ?? ""))) : resolved).controls;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/**
 * The `overrides` of `session.create` for what was chosen on top of the computer's defaults, or undefined when nothing was. Only the
 * keys a phone may choose are ever read. An effort, a window or a Kupo mode is sent with its model, because it was picked for that
 * model: a project whose own default is another model would otherwise get an option that model may not have.
 */
export function overridesFor(defaults: Controls, chosen: Controls): ControlDefaults | undefined {
  const overrides: ControlDefaults = {};
  if (chosen.env !== defaults.env) overrides.env = chosen.env;
  if (!same(chosen.budget, defaults.budget)) overrides.budget = chosen.budget;
  const model = (["modelId", "modelOptions", "preferredThinkingEffort", "kupoMode", "ultracode"] as const).some((key) => !same(chosen[key], defaults[key]));
  if (model) {
    overrides.modelId = chosen.modelId;
    overrides.modelOptions = chosen.modelOptions ?? {};
    if (chosen.kupoMode !== undefined) overrides.kupoMode = chosen.kupoMode;
    if (chosen.ultracode !== undefined) overrides.ultracode = chosen.ultracode;
    if (chosen.preferredThinkingEffort !== undefined) overrides.preferredThinkingEffort = chosen.preferredThinkingEffort;
  }
  const keys = Object.keys(overrides);
  if (keys.some((key) => !(PHONE_CONTROL_KEYS as readonly string[]).includes(key))) throw new Error("A locked control reached a new session's overrides.");
  return keys.length ? overrides : undefined;
}

/** A session limit from what was typed, or why it is not one. Counted from estimates, as the service requires a phone to accept. */
export function parseBudget(tokensText: string, usdText: string): { budget: Budget | null; error: string | null } {
  const tokensTyped = tokensText.trim(), usdTyped = usdText.trim().replace(",", ".");
  if (!tokensTyped && !usdTyped) return { budget: null, error: "Type a token limit, a USD limit or both." };
  const tokens = Number(tokensTyped), usd = Number(usdTyped);
  if (tokensTyped && (!/^\d+$/.test(tokensTyped) || !Number.isSafeInteger(tokens) || tokens < 1)) return { budget: null, error: "The token limit has to be a whole number of at least 1." };
  if (usdTyped && (!/^\d*\.?\d+$/.test(usdTyped) || !(usd >= 0.000001) || usd > 1_000_000_000)) return { budget: null, error: "The USD limit has to be an amount above 0." };
  return { budget: { kind: "limited", ...(tokensTyped ? { tokens } : {}), ...(usdTyped ? { usd } : {}), basis: "estimate" }, error: null };
}

export function budgetLabel(budget: Budget | null): string {
  if (budget?.kind !== "limited") return "No session limit";
  const usd = budget.usd === undefined ? null : `$${budget.usd >= 0.01 ? budget.usd.toFixed(2) : String(budget.usd)}`;
  return [budget.tokens === undefined ? null : `${budget.tokens.toLocaleString("en-US")} tokens`, usd].filter(Boolean).join(" or ") || "Session limit";
}
export function windowLabel(tokens: number): string {
  const short = tokens >= 1_000_000 ? `${Number((tokens / 1_000_000).toFixed(1))}M` : `${Number((tokens / 1000).toFixed(1))}K`;
  return `${short} tokens`;
}
const EFFORTS: Partial<Record<ThinkingEffort, string>> = { xhigh: "Extra high" };
export const effortLabel = (effort: ThinkingEffort): string => EFFORTS[effort] ?? effort[0]!.toUpperCase() + effort.slice(1);
