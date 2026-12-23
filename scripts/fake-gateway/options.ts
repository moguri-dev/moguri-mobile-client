import { phoneControlsViolation, resolveControls, selectModelControls, supportsModelContextWindow, envLabel, kupoModes, type ControlDefaults, type Controls, type KupoModeAvailability, type KupoOptionsReport, type Session, type Snapshot, type ThinkingEffort } from "@moguri-dev/sdk";
import { GatewayError } from "./errors.ts";

/** What the fake Kupo pool offers. Performance is not available, so the phone has one mode it must not offer. */
const KUPO_EFFORTS: ThinkingEffort[] = ["low", "medium", "high"];
const KUPO_WINDOWS = [200_000, 100_000];
const KUPO_POOL = ["fixture-model", "fixture-small"];

/** The service's checks for a session's controls, with its error codes. Nothing is ever selected in place of a refused choice. */
export function checkControls(snapshot: Snapshot, controls: Controls): void {
  const { env, modelId, modelOptions, budget } = controls;
  if (!snapshot.policy.allowedEnvs.includes(env)) throw new GatewayError(403, "env_denied", `${envLabel(env)} is excluded by the user-only allowed-env policy.`);
  const capability = snapshot.capabilities.find((entry) => entry.env === env);
  if (!capability?.ready) throw new GatewayError(409, "env_unavailable", capability?.reason || "Execution environment unavailable.");
  if (budget?.kind === "limited") {
    if (budget.basis !== "estimate" || budget.tokens === undefined && budget.usd === undefined) throw new GatewayError(409, "budget_policy", "Choose a token/USD limit and explicitly accept estimate-based accounting. No exact provider-billing cap is claimed.");
    if (budget.tokens !== undefined && (!Number.isSafeInteger(budget.tokens) || budget.tokens < 1) || budget.usd !== undefined && !(budget.usd >= 0.000001)) throw new GatewayError(400, "budget_limit", "Use positive safe token limits and USD limits of at least one micro-dollar.");
  }
  if (modelId === null) return;
  const model = snapshot.provider.models.find((entry) => entry.id === modelId);
  if (!model) throw new GatewayError(409, "model_unavailable", "That model is disabled or no longer available. No other model was selected in its place.");
  if (model.environments && !model.environments.includes(env)) throw new GatewayError(409, "model_env", "This model has not been discovered/approved in the selected environment. No endpoint or execution location was substituted.");
  const efforts = model.synthetic ? KUPO_EFFORTS : model.thinkingLevels ?? [];
  if (modelOptions?.thinkingEffort !== undefined && !efforts.includes(modelOptions.thinkingEffort)) throw new GatewayError(400, "model_thinking", "The selected model does not support that thinking effort.");
  const window = modelOptions?.contextWindow;
  if (window !== undefined && !(model.synthetic ? KUPO_WINDOWS.includes(window) : supportsModelContextWindow(model, window))) throw new GatewayError(400, "model_context", "The selected model does not support that context window.");
}

/** The controls a new session starts with: the computer's defaults, then the phone's choices, checked before anything is created. */
export function startingControls(snapshot: Snapshot, projectId: string | null, overrides: ControlDefaults | undefined) {
  const { settings } = snapshot, configuration = snapshot.projectConfigurations.find((entry) => entry.projectId === projectId);
  const resolved = resolveControls([{ source: "global", values: settings.values.startup.global }, { source: "profile", values: settings.values.startup.profile },
    { source: "project", values: configuration?.values.defaults ?? {} }], { settingsRevision: settings.revision, projectRevision: configuration?.revision ?? null }, snapshot.lastModelSelection);
  if (!overrides) return resolved;
  const { modelId, ...rest } = overrides, base = { ...resolved.controls, ...rest };
  // Another model without an effort keeps the preferred effort where that model supports it, as on the computer.
  const controls = modelId === undefined ? base : rest.modelOptions ? { ...base, modelId } :
    selectModelControls(base, modelId === null ? null : snapshot.provider.models.find((entry) => entry.id === modelId) ?? { id: modelId });
  checkControls(snapshot, controls);
  return { ...resolved, controls };
}

/** `session.configure` as the gateway and the service check it, in their order. */
export function configuredControls(snapshot: Snapshot, session: Session, expectedRevision: number, controls: Controls): Controls {
  if (session.revision !== expectedRevision) throw new GatewayError(409, "revision_conflict", "Another client changed this first. Nothing was applied; review and try again.");
  if (session.turnId) throw new GatewayError(409, "turn_active", "Stop the current turn before changing its controls.");
  const violation = phoneControlsViolation(session.controls, controls);
  if (violation) throw new GatewayError(403, "phone_scope", violation);
  checkControls(snapshot, controls);
  return controls;
}

/** The `routing.options` and `routing.modes` reads: a session that selected Kupo learns its pool's choices, every other one learns nothing. */
export function routingRead(snapshot: Snapshot, query: { type: string; sessionId?: unknown }): unknown {
  const session = snapshot.sessions.find((entry) => entry.id === query.sessionId);
  if (!session) throw new GatewayError(404, "session_not_found", "That session no longer exists.");
  const kupo = session.controls.modelId === "kupo";
  if (query.type === "routing.modes") {
    const modes: KupoModeAvailability[] = kupoModes.map(({ id }) => id === "performance" ? { mode: id, available: false, reason: "No frontier model is connected.", modelIds: [] } :
      { mode: id, available: kupo, reason: kupo ? "" : "This session does not use Kupo.", modelIds: kupo ? KUPO_POOL : [] });
    return { type: "routing.modes", modes };
  }
  const report: KupoOptionsReport = { sessionId: session.id, env: session.controls.env, options: session.controls.modelOptions ?? {}, available: kupo,
    diagnostic: kupo ? null : "This session does not use Kupo, so it has no routing options.", modelIds: kupo ? KUPO_POOL : [],
    windows: { source: "provider", values: kupo ? KUPO_WINDOWS : [] }, thinkingLevels: kupo ? KUPO_EFFORTS : [] };
  return { type: "routing.options", report };
}
