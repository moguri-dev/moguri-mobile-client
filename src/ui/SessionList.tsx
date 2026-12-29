import { SESSION_NAVIGATION_STATUSES, sessionNavigationStatuses, type Session, type SessionNavigationStatus, type SessionPromptOrder, type Snapshot } from "@moguri-dev/sdk";
import { useId, useState, type ReactNode } from "react";
import { IconButton } from "./Icon.tsx";
import { NO_FILTERS, sessionRows, type SessionFilters } from "./model.ts";
import { isArchived } from "./session-lifecycle.ts";
import { SessionName } from "./SessionName.tsx";
import { Sheet } from "./Sheet.tsx";

const ORDERS: readonly { value: SessionPromptOrder; label: string }[] = [
  { value: "default", label: "Priority" }, { value: "newest", label: "Newest prompt" }, { value: "oldest", label: "Oldest prompt" },
];

export function SessionList({ snapshot, external, filters, onFilters, onOpen, onActions }: {
  snapshot: Snapshot;
  /** The sessions started outside Moguri, which the same search and project choice narrow. */
  external?: ReactNode;
  filters: SessionFilters; onFilters: (filters: SessionFilters) => void; onOpen: (sessionId: string) => void;
  /** Opens the archive, restore and delete actions of one session. */
  onActions: (session: Session) => void;
}) {
  const [choosing, setChoosing] = useState(false), titles = useId();
  // The status counts and the first-use hint are about the list that is shown: the active sessions, or the archived ones.
  const all = sessionRows(snapshot, { ...NO_FILTERS, archived: filters.archived }), rows = sessionRows(snapshot, filters), chosen = filters.statuses.length + (filters.project === null ? 0 : 1);
  const archived = snapshot.sessions.filter(isArchived).length;
  if (!all.length && !archived && !filters.archived) return <>{external}<p className="empty">No sessions yet. Tap New session to start one.</p></>;
  const projects = [...snapshot.projects].sort((a, b) => a.name.localeCompare(b.name)), count = (status: SessionNavigationStatus) => all.filter(({ session }) => sessionNavigationStatuses(session, snapshot).includes(status)).length;
  const toggle = (status: SessionNavigationStatus) => onFilters({ ...filters, statuses: filters.statuses.includes(status) ? filters.statuses.filter((value) => value !== status) : [...filters.statuses, status] });
  const narrowed = filters.query.trim() !== "" || chosen > 0;
  return <>
    <div className="filters">
      <input type="search" aria-label="Search sessions" placeholder="Search sessions" value={filters.query} onChange={(event) => onFilters({ ...filters, query: event.target.value })} />
      <button type="button" aria-pressed={chosen > 0} onClick={() => setChoosing(true)}>Filter{chosen ? ` (${chosen})` : ""}</button>
      <button type="button" aria-pressed={filters.archived} onClick={() => onFilters({ ...filters, archived: !filters.archived })}>Archived{archived ? ` (${archived})` : ""}</button>
      <select aria-label="Sort sessions" value={filters.order} onChange={(event) => onFilters({ ...filters, order: ORDERS.find((order) => order.value === event.target.value)?.value ?? "default" })}>{ORDERS.map((order) => <option key={order.value} value={order.value}>{order.label}</option>)}</select>
    </div>
    {choosing && <Sheet label="Filter sessions" onClose={() => setChoosing(false)}>
      <fieldset><legend>Status</legend>{SESSION_NAVIGATION_STATUSES.map(({ value, label }) => (
        <label key={value} className="choice"><input type="checkbox" checked={filters.statuses.includes(value)} onChange={() => toggle(value)} /><span>{label}</span><span className="badge">{count(value)}</span></label>
      ))}</fieldset>
      <label>Project<select value={filters.project === null ? "all" : `id:${filters.project}`} onChange={(event) => onFilters({ ...filters, project: event.target.value === "all" ? null : event.target.value.slice(3) })}>
        <option value="all">Every project</option><option value="id:">Free chats</option>{projects.map((project) => <option key={project.id} value={`id:${project.id}`}>{project.name}</option>)}</select></label>
      <div className="actions"><button type="button" className="primary" onClick={() => setChoosing(false)}>Show {rows.length} {rows.length === 1 ? "session" : "sessions"}</button>
        <button type="button" disabled={!chosen} onClick={() => onFilters({ ...filters, statuses: [], project: null })}>Clear</button></div>
    </Sheet>}
    {external}
    {!rows.length && (narrowed ? <p className="empty">No session matches. <button type="button" className="link" onClick={() => onFilters({ ...filters, query: "", statuses: [], project: null })}>Show all</button></p>
      : <p className="empty">{filters.archived ? "No archived sessions." : "Every session is archived. Tap Archived to see them."}</p>)}
    <ul className="list" aria-label={filters.archived ? "Archived sessions" : "Sessions"}>
      {rows.map(({ session, project, title, indicator, needsYou }) => (
        <li key={session.id} className="session-row">
          <button className="row" onClick={() => onOpen(session.id)}>
            <span className={`dot ${indicator.kind}`} aria-hidden="true" />
            <span className="title" id={`${titles}-${session.id}`}><SessionName project={project} title={title} /></span>
            <span className={needsYou ? "status attention" : "status"}>{indicator.label}</span>
          </button>
          <IconButton icon="More" label="Session actions" aria-haspopup="dialog" aria-describedby={`${titles}-${session.id}`} onClick={() => onActions(session)} />
        </li>
      ))}
    </ul>
  </>;
}
