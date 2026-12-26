import type { ModelInfo, Snapshot } from "@moguri-dev/sdk";
import { useId, useMemo, useRef, useState } from "react";
import { Icon, IconButton } from "./Icon.tsx";
import { modelGroups, searchModelGroups } from "./model-groups.ts";
import { Sheet } from "./Sheet.tsx";

/**
 * The one way a model is picked: a button that shows the current model and opens a sheet with a search field and the models under
 * their providers. A model two providers offer is listed under both, and each entry selects its own ID.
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
  const groups = useMemo(() => modelGroups(snapshot, models), [snapshot, models]);
  const shown = useMemo(() => searchModelGroups(groups, query), [groups, query]);
  const clear = () => { setQuery(""); search.current?.focus(); };
  return (
    <Sheet label="Choose a model" onClose={onClose} focus={search}>
      <div className="search-field">
        <input ref={search} type="search" aria-label="Search models" placeholder="Search models" autoComplete="off" autoCapitalize="none" spellCheck={false} enterKeyHint="search"
          value={query} onChange={(event) => setQuery(event.target.value)} />
        {query && <IconButton icon="Close" label="Clear search" className="link" onClick={clear} />}
      </div>
      {shown.map((group, index) => (
        <section key={group.id} className="model-group">
          <h3 id={`${heading}-${index}`}>{group.name}</h3>
          <ul className="list" aria-labelledby={`${heading}-${index}`}>
            {group.models.map((model) => (
              <li key={model.id}>
                <button type="button" className="option model" aria-current={model.id === selected?.id ? "true" : undefined} onClick={() => onPick(model)}>
                  <span>{model.name}</span>{model.id === selected?.id && <Icon name="Check" />}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!shown.length && <p className="empty" role="status">No models match.</p>}
    </Sheet>
  );
}
