import { SESSION_NAVIGATION_STATUSES, sessionNavigationStatuses, type SessionNavigationStatus, type SessionPromptOrder, type Snapshot } from "@moguri-dev/sdk";
import { useState } from "react";
import { sessionRows, type SessionFilters } from "./model.ts";
import { SessionName } from "./SessionName.tsx";
import { Sheet } from "./Sheet.tsx";

const ORDERS: readonly { value: SessionPromptOrder; label: string }[] = [
  { value: "default", label: "Priority" }, { value: "newest", label: "Newest prompt" }, { value: "oldest", label: "Oldest prompt" },
];

export function SessionList({ snapshot, filters, onFilters, onOpen }: { snapshot: Snapshot; filters: SessionFilters; onFilters: (filters: SessionFilters) => void; onOpen: (sessionId: string) => void }) {
  const [choosing, setChoosing] = useState(false);
  const all = sessionRows(snapshot), rows = sessionRows(snapshot, filters), chosen = filters.statuses.length + (filters.project === null ? 0 : 1);
  if (!all.length) return <p className="empty">No sessions yet. Tap New session to start one.</p>;
  const projects = [...snapshot.projects].sort((a, b) => a.name.localeCompare(b.name)), count = (status: SessionNavigationStatus) => all.filter(({ session }) => sessionNavigationStatuses(session, snapshot).includes(status)).length;
  const toggle = (status: SessionNavigationStatus) => onFilters({ ...filters, statuses: filters.statuses.includes(status) ? filters.statuses.filter((value) => value !== status) : [...filters.statuses, status] });
  return <>
    <div className="filters">
      <input type="search" aria-label="Search sessions" placeholder="Search sessions" value={filters.query} onChange={(event) => onFilters({ ...filters, query: event.target.value })} />
      <button type="button" aria-pressed={chosen > 0} onClick={() => setChoosing(true)}>Filter{chosen ? ` (${chosen})` : ""}</button>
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
    {!rows.length && <p className="empty">No session matches. <button type="button" className="link" onClick={() => onFilters({ ...filters, query: "", statuses: [], project: null })}>Show all</button></p>}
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
  </>;
}
