import { wordMatch, type Controls, type Snapshot } from "@moguri-dev/sdk";
import { useMemo, useState } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { ASK_MOGURI_INTRO } from "./ask-moguri.ts";
import { overridesFor, startupControls } from "./controls.ts";
import { useAction } from "./hooks.ts";
import { IconButton } from "./Icon.tsx";
import { ASK_MOGURI, isKupo, startupOptions } from "./model.ts";
import { savedControls, type SavedDefaults } from "./session-defaults.ts";
import { NEW_SESSION_KUPO_NOTE, OptionsLine, optionRows, OptionsSheet } from "./SessionOptions.tsx";

export function NewSession({ client, snapshot, saved, onBack, onCreated }: {
  client: PhoneClient; snapshot: Snapshot;
  /** The defaults kept on this phone in Settings, or null when new sessions follow the computer. */
  saved: SavedDefaults | null;
  onBack: () => void; onCreated: (sessionId: string) => void;
}) {
  const { busy, error, run } = useAction();
  // What the user picked for this one session. Null until they pick something, so it starts from the phone's saved defaults or the computer's own.
  const [chosen, setChosen] = useState<Controls | null>(null), [picking, setPicking] = useState(false);
  const general = useMemo(() => startupControls(snapshot, null), [snapshot]);
  const phone = useMemo(() => saved && savedControls(snapshot, general, saved), [snapshot, general, saved]);
  // Only what differs from the computer's defaults is sent, whether it was saved on the phone or picked here.
  const controls = chosen ?? phone?.controls ?? general, overrides = overridesFor(general, controls), usesSaved = phone !== null && chosen === null;
  const start = (projectId: string | null, reference?: "moguri") => void run(async () => {
    // The computer checks every choice before it creates anything, so a refused one leaves no session behind.
    const { id } = await client.command({ type: "session.create", projectId, ...(overrides ? { overrides } : {}), ...(reference ? { reference } : {}) });
    if (!id) throw new Error("Moguri did not return the new session. Check the Sessions list before trying again.");
    onCreated(id);
  });
  const [query, setQuery] = useState("");
  const projects = snapshot.projects.filter((project) => wordMatch(query, project.name)).sort((a, b) => a.name.localeCompare(b.name));
  // A project can have defaults of its own; only those that differ from the computer's are spelled out, and only while no model was picked here.
  const own = useMemo(() => {
    const shown = startupOptions(snapshot, null), differing = new Map<string, string>();
    for (const project of snapshot.projects) {
      const { model, effort } = startupOptions(snapshot, project.id);
      if (model !== shown.model || effort !== shown.effort) differing.set(project.id, `${model}, effort: ${effort}`);
    }
    return differing;
  }, [snapshot]);
  const modelPicked = overrides?.modelId !== undefined;
  const kupo = isKupo(snapshot, controls.modelId);
  return (
    <main className="new-session">
      <header className="bar">
        <IconButton icon="Back" label="Back to list" className="link" onClick={onBack} />
        <div className="heading"><h1>New session</h1></div>
      </header>
      <p className="hint">Pick a project, or start a free chat without one. {usesSaved ? "It uses the defaults you saved on this phone in Settings; everything else comes from the defaults set on your computer."
        : overrides ? "It starts with what you chose here; everything else comes from the defaults set on your computer." : "It uses the defaults set on your computer."}</p>
      {usesSaved && phone.notes.map((note) => <p key={note} className="notice" role="status">{note}</p>)}
      <OptionsLine label={usesSaved ? "Your defaults on this phone" : overrides ? "Options for this session" : "Defaults on your computer"} rows={optionRows(snapshot, controls)} onChange={() => setPicking(true)} />
      {(overrides || phone && !usesSaved) && <div className="actions">
        {overrides && <button type="button" className="link" onClick={() => setChosen(phone ? general : null)}>Use the computer's defaults</button>}
        {phone && !usesSaved && <button type="button" className="link" onClick={() => setChosen(null)}>Use your saved defaults</button>}
      </div>}
      {picking && <OptionsSheet snapshot={snapshot} controls={controls} routing={null} busy={false} error={null} locked={null} onChange={setChosen} onClose={() => setPicking(false)}
        kupoNote={kupo ? NEW_SESSION_KUPO_NOTE : null} />}
      {error && <p className="error" role="alert">{error}</p>}
      {snapshot.projects.length > 1 && <input type="search" aria-label="Search projects" placeholder="Search projects" value={query} onChange={(event) => setQuery(event.target.value)} />}
      <ul className="list" aria-label="Where to start">
        <li><button className="option" disabled={busy} onClick={() => start(null)}>Free chat</button></li>
        {wordMatch(query, ASK_MOGURI) && <li><button className="option" disabled={busy} onClick={() => start(null, "moguri")}>{ASK_MOGURI} <small>{ASK_MOGURI_INTRO} Runs on Local.</small></button></li>}
        {projects.map((project) => (
          <li key={project.id}><button className="option" disabled={busy} onClick={() => start(project.id)}>{project.name}{!modelPicked && own.has(project.id) && <> <small>Its own default: {own.get(project.id)}</small></>}</button></li>
        ))}
      </ul>
      {query.trim() && !projects.length && <p className="empty">No project matches.</p>}
    </main>
  );
}
