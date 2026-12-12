import type { Snapshot } from "@moguri-dev/sdk";
import { sessionRows } from "./model.ts";
import { SessionName } from "./SessionName.tsx";

export function SessionList({ snapshot, onOpen }: { snapshot: Snapshot; onOpen: (sessionId: string) => void }) {
  const rows = sessionRows(snapshot);
  if (!rows.length) return <p className="empty">No sessions yet. Tap New session to start one.</p>;
  return (
    <ul className="list" aria-label="Sessions">
      {rows.map(({ session, project, title, indicator, needsYou }) => (
        <li key={session.id}>
          <button className="row" onClick={() => onOpen(session.id)}>
            <span className={`dot ${indicator.kind}`} aria-hidden="true" />
            <span className="title"><SessionName project={project} title={title} /></span>
            <span className={needsYou ? "status attention" : "status"}>{indicator.label}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
