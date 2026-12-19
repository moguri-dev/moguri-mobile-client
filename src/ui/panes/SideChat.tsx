import { sessionIndicator, sessionTitle, type Session, type Snapshot } from "@moguri-dev/sdk";
import type { PhoneClient } from "../../gateway/client.ts";
import { useAction } from "../hooks.ts";

/** Questions next to the main task. A side chat reads what the session knows and opens as its own chat; it cannot start another one. */
export function SideChat({ client, snapshot, session, onOpenSession }: { client: PhoneClient; snapshot: Snapshot; session: Session; onOpenSession: (id: string) => void }) {
  const action = useAction();
  const chats = snapshot.sessions.filter((entry) => entry.kind === "side" && entry.parentSessionId === session.id && entry.createdParentSessionId === session.id && entry.archivedAt === null);
  const start = () => void action.run(async () => {
    const { id } = await client.command({ type: "session.side", sessionId: session.id });
    if (!id) throw new Error("Moguri did not return the side chat. Look for it in this list before trying again.");
    onOpenSession(id);
  });
  return (
    <section aria-label="Side chats">
      <p className="hint">Ask about this session without interrupting it.</p>
      <ul className="list" aria-label="This session's side chats">{chats.map((chat) => (
        <li key={chat.id}><button type="button" className="row" onClick={() => onOpenSession(chat.id)}><span className={`dot ${sessionIndicator(chat, snapshot).kind}`} aria-hidden="true" /><span className="title">{sessionTitle(chat)}</span><span className="status">{sessionIndicator(chat, snapshot).label}</span></button></li>
      ))}</ul>
      <button type="button" className={chats.length ? "" : "primary"} disabled={action.busy || session.status === "archived"} onClick={start}>{action.busy ? "Starting…" : "New side chat"}</button>
      {action.error && <p className="error" role="alert">{action.error}</p>}
    </section>
  );
}
