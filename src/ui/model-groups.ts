import { searchModels, splitOlderModels, starredModelGroups, type ModelInfo, type Snapshot } from "@moguri-dev/sdk";

/** One heading of the model picker with the models under it. A model can sit in several groups; each entry is picked by its own ID. */
export interface ModelGroup { id: string; name: string; models: ModelInfo[] }

const MOGURI: Pick<ModelGroup, "id" | "name"> = { id: "moguri", name: "Moguri" };
const COPILOT: Pick<ModelGroup, "id" | "name"> = { id: "github-copilot", name: "GitHub Copilot" };
const OTHER: Pick<ModelGroup, "id" | "name"> = { id: "unknown", name: "Other provider" };

/** The provider a model is listed under, found the way the computer's model menu finds it. Kupo is Moguri's own. */
function providerOf(snapshot: Pick<Snapshot, "provider">, model: ModelInfo): Pick<ModelGroup, "id" | "name"> {
  if (model.synthetic) return MOGURI;
  const providers = snapshot.provider.catalogue?.providers ?? [], listed = providers.find((entry) => entry.id === model.providerId);
  if (listed) return listed;
  return model.source === "copilot" || !model.providerId && !model.source ? providers.find((entry) => entry.scope === "copilot") ?? COPILOT : OTHER;
}

/**
 * The models under a heading per provider, providers in the order their first model appears and models in the order given.
 * `leading` groups go in front as they are, for a group that is not a provider.
 */
export function modelGroups(snapshot: Pick<Snapshot, "provider">, models: readonly ModelInfo[], leading: readonly ModelGroup[] = []): ModelGroup[] {
  const groups = new Map<string, ModelGroup>();
  for (const model of models) {
    const { id, name } = providerOf(snapshot, model), group = groups.get(id) ?? { id, name, models: [] };
    group.models.push(model);
    groups.set(id, group);
  }
  return [...leading, ...groups.values()];
}

/** What a provider's list shows at once, and the older versions that wait under More models. An older version in use is shown at once. */
export function moreModels(group: ModelGroup, selectedId: string | null): { shown: ModelInfo[]; more: ModelInfo[] } {
  if (group.id === STARRED_GROUP) return { shown: group.models, more: [] };
  const { latest, older } = splitOlderModels(group.models);
  return { shown: [...latest, ...older.filter((model) => model.id === selectedId)], more: older.filter((model) => model.id !== selectedId) };
}

/** The groups with only the models that match the query, best match first inside each group. A group's name counts as its models' provider. Empty groups are dropped. */
export const STARRED_GROUP = "starred";
/** The starred models in the order given, as the group that goes in front of the providers. Null when none of these models is starred. */
export function starredGroup(models: readonly ModelInfo[], favorites: readonly string[]): ModelGroup | null {
  const { starred } = starredModelGroups(models, favorites);
  return starred.length ? { id: STARRED_GROUP, name: "Starred", models: starred } : null;
}

export function searchModelGroups(groups: readonly ModelGroup[], query: string): ModelGroup[] {
  return groups.map((group) => ({ ...group, models: searchModels(group.models, query, () => group.name) })).filter((group) => group.models.length > 0);
}
