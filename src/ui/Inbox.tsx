import type { Snapshot } from "@moguri-dev/sdk";
import type { PhoneClient } from "../gateway/client.ts";
import { useAction } from "./hooks.ts";
import { inboxEntries } from "./model.ts";
import { SessionName } from "./SessionName.tsx";

const reasons: Record<string, string> = { question: "Question", approval: "Approval", failed: "Error", "script-review": "Script review", "pr-ready": "Ready to merge", "review-run": "Code review" };

/** `quiet` leaves out the line that nothing needs the user, for when something else on the screen already does. */
export function Inbox({ client, snapshot, onOpen, quiet = false }: { client: PhoneClient; snapshot: Snapshot; onOpen: (sessionId: string) => void; quiet?: boolean }) {
  const entries = inboxEntries(snapshot);
  const { busy, error, run } = useAction();
  const unread = entries.filter((entry) => !entry.attention.acknowledged).map((entry) => entry.attention.id);
  if (!entries.length) return quiet ? null : <p className="empty">Nothing needs you right now.</p>;
  return (
    <section aria-label="Inbox">
      {unread.length > 0 && (
        <button className="link" disabled={busy} onClick={() => void run(() => client.command({ type: "attention.acknowledge", attentionIds: unread.slice(0, 100) }))}>
          Mark all read
        </button>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="list">
        {entries.map(({ attention, session, project, title }) => (
          <li key={attention.id} className={attention.acknowledged ? "read" : "unread"}>
            <button className="row" disabled={!session} onClick={() => session && onOpen(session.id)}>
              <span className="badge">{reasons[attention.reason] ?? attention.reason}</span>
              <span className="title"><SessionName project={project} title={title} /></span>
              <time dateTime={attention.createdAt}>{new Date(attention.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
