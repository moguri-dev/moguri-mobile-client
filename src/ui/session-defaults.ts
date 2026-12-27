import { envLabel, envValues, kupoModes, modelsForEnv, type Controls, type Snapshot, type ThinkingEffort } from "@moguri-dev/sdk";
import { choicesFor, envChoices, withBudget, withEnv, withModel } from "./controls.ts";

/**
 * The options this phone starts its new sessions with, when the user chose their own in Settings. Only what a phone may choose is kept,
 * and only on the phone: the computer's settings never change. Autonomy, approvals and verbosity always come from the computer.
 */
export type SavedDefaults = Pick<Controls, "env" | "modelId" | "budget" | "modelOptions" | "preferredThinkingEffort" | "kupoMode" | "ultracode">;

const EFFORTS: readonly ThinkingEffort[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const keyFor = (origin: string, deviceId: string): string => `moguri.phone.new-session.v1:${origin}:${deviceId}`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const isAmount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

function budgetOf(value: unknown): Controls["budget"] | null {
  if (!isRecord(value)) return null;
  if (value.kind === "unlimited") return { kind: "unlimited" };
  const { tokens, usd } = value;
  if (value.kind !== "limited" || tokens === undefined && usd === undefined || tokens !== undefined && !isCount(tokens) || usd !== undefined && !isAmount(usd)) return null;
  return { kind: "limited", ...(tokens === undefined ? {} : { tokens }), ...(usd === undefined ? {} : { usd }), basis: "estimate" };
}

/** The saved choice with only the fields it may hold, or null when any of them is not what this app would have saved. */
function parse(value: unknown): SavedDefaults | null {
  if (!isRecord(value)) return null;
  const env = envValues.find((entry) => entry === value.env), budget = budgetOf(value.budget), options = value.modelOptions ?? {};
  if (!env || !budget || !isRecord(options) || value.modelId !== null && (typeof value.modelId !== "string" || !value.modelId)) return null;
  const thinkingEffort = EFFORTS.find((entry) => entry === options.thinkingEffort), preferred = EFFORTS.find((entry) => entry === value.preferredThinkingEffort);
  const kupoMode = kupoModes.find((mode) => mode.id === value.kupoMode)?.id, contextWindow = options.contextWindow;
  if (options.thinkingEffort !== undefined && !thinkingEffort || value.preferredThinkingEffort !== undefined && !preferred || value.kupoMode !== undefined && !kupoMode) return null;
  if (contextWindow !== undefined && !isCount(contextWindow) || value.ultracode !== undefined && typeof value.ultracode !== "boolean") return null;
  const modelOptions = { ...(thinkingEffort ? { thinkingEffort } : {}), ...(contextWindow === undefined ? {} : { contextWindow }) };
  return { env, modelId: value.modelId, budget, ...(Object.keys(modelOptions).length ? { modelOptions } : {}), ...(preferred ? { preferredThinkingEffort: preferred } : {}), ...(kupoMode ? { kupoMode } : {}),
    ...(typeof value.ultracode === "boolean" ? { ultracode: value.ultracode } : {}) };
}

/** What a phone may choose out of a session's controls, as it is saved. */
export function savedFrom({ env, modelId, budget, modelOptions, preferredThinkingEffort, kupoMode, ultracode }: Controls): SavedDefaults {
  return { env, modelId, budget, ...(modelOptions ? { modelOptions } : {}), ...(preferredThinkingEffort ? { preferredThinkingEffort } : {}), ...(kupoMode ? { kupoMode } : {}),
    ...(ultracode === undefined ? {} : { ultracode }) };
}

/** The choice saved for this computer and this pairing, or null when new sessions follow the computer. Unreadable data is discarded. */
export function loadSessionDefaults(origin: string, deviceId: string, storage: Storage = localStorage): SavedDefaults | null {
  const key = keyFor(origin, deviceId), raw = storage.getItem(key);
  if (!raw) return null;
  try {
    const parsed = parse(JSON.parse(raw));
    if (parsed) return parsed;
    console.error("Discarded saved defaults for new sessions with an unexpected shape.");
  } catch (error) {
    console.error("Discarded unreadable saved defaults for new sessions.", error);
  }
  storage.removeItem(key);
  return null;
}

/** Saves the choice on this phone, or with null goes back to the computer's defaults. Throws when the phone cannot store it. */
export function saveSessionDefaults(origin: string, deviceId: string, saved: SavedDefaults | null, storage: Storage = localStorage): void {
  if (saved) storage.setItem(keyFor(origin, deviceId), JSON.stringify(saved));
  else storage.removeItem(keyFor(origin, deviceId));
}

/**
 * The controls a new session starts with: the saved choice on top of `general`, the computer's own defaults. What the computer no
 * longer offers is not used, and each note says what is used instead. The saved choice itself stays, in case it is offered again.
 */
export function savedControls(snapshot: Snapshot, general: Controls, saved: SavedDefaults): { controls: Controls; notes: string[] } {
  const notes: string[] = [], ready = envChoices(snapshot).some((entry) => entry.env === saved.env && entry.ready);
  if (!ready) notes.push(`${envLabel(saved.env)}, which you saved for new sessions, is not available on your computer right now. They run on ${envLabel(general.env)}.`);
  const placed = withBudget(ready ? withEnv(snapshot, general, saved.env) : general, saved.budget);
  if (saved.modelId === null) return { controls: withModel(placed, null), notes };
  const model = modelsForEnv(snapshot.provider.models, placed.env).find((entry) => entry.id === saved.modelId);
  if (!model) {
    notes.push("The model you saved for new sessions is not offered by your computer right now. They use your computer's default model.");
    return { controls: placed, notes };
  }
  const { modelOptions: _options, preferredThinkingEffort: _preferred, kupoMode: _mode, ultracode: _ultracode, ...rest } = placed;
  const choices = choicesFor(snapshot, { ...rest, modelId: model.id }, null), { thinkingEffort, contextWindow } = saved.modelOptions ?? {};
  const modelOptions = { ...(thinkingEffort && choices.efforts.includes(thinkingEffort) ? { thinkingEffort } : {}), ...(contextWindow && choices.windows.includes(contextWindow) ? { contextWindow } : {}) };
  return { notes, controls: { ...rest, modelId: model.id, ...(Object.keys(modelOptions).length ? { modelOptions } : {}),
    ...(saved.preferredThinkingEffort ? { preferredThinkingEffort: saved.preferredThinkingEffort } : {}), ...(choices.kupo && saved.kupoMode ? { kupoMode: saved.kupoMode } : {}),
    ...(model.ultracode && saved.ultracode !== undefined ? { ultracode: saved.ultracode } : {}) } };
}
