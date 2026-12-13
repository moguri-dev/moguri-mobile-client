import type { ActivityEntry, Session } from "@moguri-dev/sdk";
import { useEffect, useState } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { plainTerminal } from "./terminal-text.ts";

/** The commands the agent ran in this session, read-only, with each one's retained output on demand. */
export function AgentCommands({ client, session }: { client: PhoneClient; session: Session }) {
  const [commands, setCommands] = useState<ActivityEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    client.agentCommands(session.id, stop.signal).then((activity) => { setCommands(activity.entries); setError(null); }, (failure: unknown) => {
      if (stop.signal.aborted) return;
      console.error("Reading the agent's commands failed.", failure);
      setError(failure instanceof Error ? failure.message : "The agent's commands could not be read.");
    });
    return () => stop.abort();
    // A new message is the cheapest sign that the agent may have run something.
  }, [client, session.id, session.messages.length]);
  return (
    <section className="card" aria-label="Agent commands">
      {error && <p className="error" role="alert">{error}</p>}
      {!error && commands === null && <p className="hint" role="status">Loading…</p>}
      {commands?.length === 0 && <p className="empty">The agent has not run a command in this session.</p>}
      <ul className="commands">
        {commands?.map((entry) => <AgentCommand key={entry.id} client={client} entry={entry} />)}
      </ul>
    </section>
  );
}

function AgentCommand({ client, entry }: { client: PhoneClient; entry: ActivityEntry }) {
  const [output, setOutput] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = (open: boolean) => {
    if (!open || !entry.hasOutput) return;
    client.agentCommandOutput(entry.sessionId, entry.id).then((result) => { setOutput(result.content?.text ?? ""); setError(null); }, (failure: unknown) => {
      console.error("Reading a command's output failed.", failure);
      setError(failure instanceof Error ? failure.message : "The output could not be read.");
    });
  };
  return (
    <li>
      <details onToggle={(event) => load(event.currentTarget.open)}>
        <summary><code>{entry.subject ?? entry.label}</code> <span className="badge">{entry.status}</span></summary>
        {error ? <p className="error" role="alert">{error}</p>
          : !entry.hasOutput ? <p className="hint">No output was kept.</p>
          : output === null ? <p className="hint" role="status">Loading…</p>
          : <pre>{plainTerminal(output) || "(empty)"}</pre>}
      </details>
    </li>
  );
}
