import { wordMatch, type Controls, type Snapshot } from "@moguri-dev/sdk";
import { useMemo, useState } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { ASK_MOGURI_INTRO } from "./ask-moguri.ts";
import { overridesFor, startupControls } from "./controls.ts";
import { useAction } from "./hooks.ts";
import { ASK_MOGURI, startupOptions } from "./model.ts";
import { OptionsLine, optionRows, OptionsSheet } from "./SessionOptions.tsx";

export function NewSession({ client, snapshot, onBack, onCreated }: { client: PhoneClient; snapshot: Snapshot; onBack: () => void; onCreated: (sessionId: string) => void }) {
  const { busy, error, run } = useAction();
  // What the user picked on top of the computer's defaults. Null until they pick something, so the defaults stay the computer's own.
  const [chosen, setChosen] = useState<Controls | null>(null), [picking, setPicking] = useState(false);
  const general = useMemo(() => startupControls(snapshot, null), [snapshot]);
  const controls = chosen ?? general, overrides = overridesFor(general, controls);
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
  const kupo = snapshot.provider.models.find((model) => model.id === controls.modelId)?.synthetic === true;
  return (
    <main className="new-session">
      <header className="bar">
        <button className="link" onClick={onBack} aria-label="Back to list">‹ Back</button>
        <div className="heading"><h1>New session</h1></div>
      </header>
      <p className="hint">Pick a project, or start a free chat without one. {overrides ? "It starts with what you chose here; everything else comes from the defaults set on your computer." : "It uses the defaults set on your computer."}</p>
      <OptionsLine label={overrides ? "Options for this session" : "Defaults on your computer"} rows={optionRows(snapshot, controls)} onChange={() => setPicking(true)} />
      {overrides && <div className="actions"><button type="button" className="link" onClick={() => setChosen(null)}>Use the computer's defaults</button></div>}
      {picking && <OptionsSheet snapshot={snapshot} controls={controls} routing={null} busy={false} error={null} locked={null} onChange={setChosen} onClose={() => setPicking(false)}
        kupoNote={kupo ? "Kupo starts with Balanced routing. Change its routing and context window in the session's options once it exists, where your computer says what is ready." : null} />}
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
