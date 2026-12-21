import { wordMatch, type Snapshot } from "@moguri-dev/sdk";
import { useMemo, useState } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { useAction } from "./hooks.ts";
import { startupOptions } from "./model.ts";
import { Options } from "./Options.tsx";

export function NewSession({ client, snapshot, onBack, onCreated }: { client: PhoneClient; snapshot: Snapshot; onBack: () => void; onCreated: (sessionId: string) => void }) {
  const { busy, error, run } = useAction();
  const start = (projectId: string | null) => void run(async () => {
    const { id } = await client.command({ type: "session.create", projectId });
    if (!id) throw new Error("Moguri did not return the new session. Check the Sessions list before trying again.");
    onCreated(id);
  });
  const [query, setQuery] = useState("");
  const projects = snapshot.projects.filter((project) => wordMatch(query, project.name)).sort((a, b) => a.name.localeCompare(b.name));
  // A project can have defaults of its own; only those that differ from the computer's are spelled out.
  const defaults = useMemo(() => {
    const general = startupOptions(snapshot, null), own = new Map<string, string>();
    for (const project of snapshot.projects) {
      const { model, effort } = startupOptions(snapshot, project.id);
      if (model !== general.model || effort !== general.effort) own.set(project.id, `${model}, effort: ${effort}`);
    }
    return { general, own };
  }, [snapshot]);
  return (
    <main className="new-session">
      <header className="bar">
        <button className="link" onClick={onBack} aria-label="Back to list">‹ Back</button>
        <div className="heading"><h1>New session</h1></div>
      </header>
      <p className="hint">Pick a project, or start a free chat without one. It uses the defaults set on your computer.</p>
      <Options label="Defaults on your computer" rows={[["Model", defaults.general.model], ["Effort", defaults.general.effort]]} />
      {error && <p className="error" role="alert">{error}</p>}
      {snapshot.projects.length > 1 && <input type="search" aria-label="Search projects" placeholder="Search projects" value={query} onChange={(event) => setQuery(event.target.value)} />}
      <ul className="list" aria-label="Where to start">
        <li><button className="option" disabled={busy} onClick={() => start(null)}>Free chat</button></li>
        {projects.map((project) => (
          <li key={project.id}><button className="option" disabled={busy} onClick={() => start(project.id)}>{project.name}{defaults.own.has(project.id) && <> <small>Its own default: {defaults.own.get(project.id)}</small></>}</button></li>
        ))}
      </ul>
      {query.trim() && !projects.length && <p className="empty">No project matches.</p>}
    </main>
  );
}
