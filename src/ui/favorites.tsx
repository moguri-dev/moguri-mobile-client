import { ClientError, type ModelInfo, type Snapshot } from "@moguri-dev/sdk";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { PhoneClient } from "../gateway/client.ts";

/** The starred models of the profile and the one settings change a phone may send: starring or unstarring a model. */
export interface FavoriteModels { ids: readonly string[]; set: (model: Pick<ModelInfo, "id">, favorite: boolean) => Promise<void> }

const Context = createContext<FavoriteModels | null>(null);
/** Null where nothing provides the stars, such as a picker shown before the computer answered. The picker then has no stars. */
export const useFavoriteModels = (): FavoriteModels | null => useContext(Context);

export function FavoriteModelsProvider({ client, snapshot, children }: { client: PhoneClient; snapshot: Snapshot | null; children: ReactNode }) {
  const ids = snapshot?.settings.values.favoriteModels, revision = snapshot?.settings.revision;
  const value = useMemo((): FavoriteModels | null => revision === undefined ? null : {
    ids: ids ?? [],
    set: async (model, favorite) => {
      const send = (expectedRevision: number) => client.command({ type: "models.favorite.set", modelId: model.id, favorite, expectedRevision });
      try {
        await send(revision);
      } catch (failure) {
        // Another setting changed on the computer meanwhile. A star touches nothing else, so it is sent once more at the new revision.
        if (!(failure instanceof ClientError) || failure.code !== "revision_conflict") throw failure;
        await client.refreshNow();
        const fresh = client.getState().snapshot?.settings.revision;
        if (fresh === undefined || fresh === revision) throw failure;
        await send(fresh);
      }
    },
  }, [client, ids, revision]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
