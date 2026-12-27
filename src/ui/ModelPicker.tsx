import { CLAUDE_AGENT_PROVIDER_ID, type ModelInfo, type Snapshot } from "@moguri-dev/sdk";
import { useId, useMemo, useRef, useState } from "react";
import { claudeCodeNote, claudeInstallation } from "./claude-code.ts";
import { useFavoriteModels } from "./favorites.tsx";
import { useAction } from "./hooks.ts";
import { Icon, IconButton } from "./Icon.tsx";
import { modelGroups, moreModels, searchModelGroups, starredGroup } from "./model-groups.ts";
import { Sheet } from "./Sheet.tsx";

/**
 * The one way a model is picked: a button that shows the current model and opens a sheet with a search field and the models under
 * their providers. A model two providers offer is listed under both, and each entry selects its own ID. The star beside a model keeps
 * it in a Starred group in front; a star is one provider's offering, so the other provider's entry stays unstarred.
 * Older versions of a model family wait under More models at the end of their provider; a search looks through them too.
 */
export function ModelPicker({ snapshot, models, selected, none, disabled, onPick }: {
  snapshot: Pick<Snapshot, "provider">;
  /** The models that can be picked here, in the order the computer lists them. */
  models: readonly ModelInfo[];
  selected: ModelInfo | null;
  /** What the button says while no model of the list is selected. */
  none: string;
  disabled: boolean;
  onPick: (model: ModelInfo) => void;
}) {
  const [open, setOpen] = useState(false), name = useId(), value = useId();
  return (
    <div className="picker-field">
      <span id={name}>Model</span>
      <button type="button" className="picker" aria-haspopup="dialog" aria-labelledby={`${name} ${value}`} disabled={disabled || !models.length} onClick={() => setOpen(true)}>
        <span id={value} className="picker-value">{selected?.name ?? none}</span><Icon name="Down" />
      </button>
      {open && <ModelSheet snapshot={snapshot} models={models} selected={selected} onClose={() => setOpen(false)} onPick={(model) => { setOpen(false); onPick(model); }} />}
    </div>
  );
}

function ModelSheet({ snapshot, models, selected, onPick, onClose }: {
  snapshot: Pick<Snapshot, "provider">; models: readonly ModelInfo[]; selected: ModelInfo | null; onPick: (model: ModelInfo) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState(""), search = useRef<HTMLInputElement>(null), heading = useId();
  const favorites = useFavoriteModels(), star = useAction();
  const groups = useMemo(() => { const starred = favorites && starredGroup(models, favorites.ids); return modelGroups(snapshot, models, starred ? [starred] : []); }, [snapshot, models, favorites]);
  const shown = useMemo(() => searchModelGroups(groups, query), [groups, query]);
  const [open, setOpen] = useState<readonly string[]>([]), installation = claudeInstallation(snapshot), searching = query.trim() !== "";
  const row = (model: ModelInfo) => (
    <li key={model.id} className="model-row">
      <button type="button" className="option model" aria-current={model.id === selected?.id ? "true" : undefined} onClick={() => onPick(model)}>
        <span>{model.name}</span>{model.id === selected?.id && <Icon name="Check" />}
      </button>
      {favorites && <IconButton icon="Star" label={`Star ${model.name}`} className="link star" aria-pressed={favorites.ids.includes(model.id)} disabled={star.busy}
        onClick={() => void star.run(() => favorites.set(model, !favorites.ids.includes(model.id)))} />}
    </li>
  );
  const clear = () => { setQuery(""); search.current?.focus(); };
  return (
    <Sheet label="Choose a model" onClose={onClose} focus={search}>
      <div className="search-field">
        <input ref={search} type="search" aria-label="Search models" placeholder="Search models" autoComplete="off" autoCapitalize="none" spellCheck={false} enterKeyHint="search"
          value={query} onChange={(event) => setQuery(event.target.value)} />
        {query && <IconButton icon="Close" label="Clear search" className="link" onClick={clear} />}
      </div>
      {shown.map((group, index) => {
        const { shown: first, more } = searching ? { shown: group.models, more: [] } : moreModels(group, selected?.id ?? null), expanded = open.includes(group.id);
        return (
          <section key={group.id} className="model-group">
            <h3 id={`${heading}-${index}`}>{group.name}</h3>
            {group.id === CLAUDE_AGENT_PROVIDER_ID && installation && <p className="hint">{claudeCodeNote(installation)}</p>}
            {first.length > 0 && <ul className="list" aria-labelledby={`${heading}-${index}`}>{first.map(row)}</ul>}
            {more.length > 0 && <>
              <button type="button" className="link more-models" aria-expanded={expanded} aria-label={`More models (${more.length}) from ${group.name}`}
                onClick={() => setOpen(expanded ? open.filter((id) => id !== group.id) : [...open, group.id])}>More models ({more.length})<Icon name={expanded ? "Up" : "Down"} /></button>
              {expanded && <ul className="list" aria-label={`Older models from ${group.name}`}>{more.map(row)}</ul>}
            </>}
          </section>
        );
      })}
      {!shown.length && <p className="empty" role="status">No models match.</p>}
      {star.error && <p className="error" role="alert">{star.error}</p>}
    </Sheet>
  );
}
