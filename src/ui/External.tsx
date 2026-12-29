import { EXTERNAL_LIMITS, EXTERNAL_UNMETERED_NOTICE, ExternalChatFeed, externalActionContext, externalApprovalStatusLabel, externalKindLabel, externalSessionActions, externalSessionsEnabled, externalSessionTitle,
  externalStatusLine, waitingExternalApprovals, type ExternalAction, type ExternalActionAvailability, type ExternalActivity, type ExternalApproval, type ExternalChat, type ExternalSession, type Snapshot } from "@moguri-dev/sdk";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { ChatJumps, TurnsSheet } from "./ChatNavigation.tsx";
import { loadChatPosition, saveChatPosition } from "./chat-position.ts";
import { useChatScroll } from "./chat-scroll.ts";
import { ClaudeLogo } from "./ClaudeLogo.tsx";
import { Conversation } from "./Conversation.tsx";
import { externalMessages, externalTurns } from "./external-chat.ts";
import { useAction, useRead, useWhile } from "./hooks.ts";
import { Icon, IconButton, type IconName } from "./Icon.tsx";
import { NO_FILTERS, type SessionFilters } from "./model.ts";
import { PaneStatus } from "./panes/PaneStatus.tsx";
import { ChangesView, FilesView, PlanSteps } from "./panes/WorkspacePanes.tsx";
import { Tabs } from "./Tabs.tsx";

const LIVE_MS = 5000;
const time = (value: string) => new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const folder = (session: Pick<ExternalSession, "cwd">) => session.cwd.split(/[\\/]/).filter(Boolean).slice(-2).join("/");
/** The folder and the session's name. A session without a name is titled by its folder, which is then not said twice. */
function Heading({ session }: { session: ExternalSession }) {
  const title = externalSessionTitle(session), named = !folder(session).endsWith(title);
  return <><span className="project">{folder(session)}</span>{named ? ` ${title}` : session.shortId ? ` ${session.shortId}` : ""}</>;
}

/** Sessions that still run somewhere, as the computer sorts them: the ones that wait for the user first. */
const listed = (snapshot: Pick<Snapshot, "external">): ExternalSession[] => snapshot.external?.sessions ?? [];
/** The external sessions the list's search and project choice leave. They have no Moguri status and cannot be archived here. */
function matching(snapshot: Pick<Snapshot, "external">, { query, project, statuses, archived }: SessionFilters): ExternalSession[] {
  const words = query.trim().toLowerCase();
  if (archived || statuses.length) return [];
  return listed(snapshot).filter((session) => (project === null || (session.projectId ?? "") === project) && (!words || `${session.cwd} ${externalSessionTitle(session)}`.toLowerCase().includes(words)));
}

/** Claude Code sessions started outside Moguri, as a group of the session list. The ones that need an answer are on top. */
export function ExternalList({ snapshot, filters = NO_FILTERS, onOpen }: { snapshot: Snapshot; filters?: SessionFilters; onOpen: (externalSessionId: string) => void }) {
  const sessions = matching(snapshot, filters), { external } = snapshot, enabled = externalSessionsEnabled(snapshot.settings.values);
  const failing = enabled && external?.watch && external.watch.status !== "ok" && !filters.archived ? external.watch : null;
  if (!sessions.length && !failing) return null;
  return <>
    <section className="external-group" aria-label="External sessions">
      <h2 className="group-title">External sessions</h2>
      {!enabled && <p className="notice" role="status">External sessions are turned off on your computer, so this list no longer changes.</p>}
      {failing && <p className="notice" role="status">Your computer cannot list Claude Code sessions right now{failing.diagnostic ? `: ${failing.diagnostic}` : "."}</p>}
      {sessions.length > 0 && !external?.hooks?.installed && <p className="hint">Moguri's hook is not installed in Claude Code, so sessions can be watched but not answered or noted. Install it in Moguri on your computer.</p>}
      <ul className="list" aria-label="External sessions">
        {sessions.map((session) => {
          const waiting = waitingExternalApprovals(snapshot, session.id).length;
          return (
            <li key={session.id}>
              <button className="row external-row" onClick={() => onOpen(session.id)}>
                <span className={`dot ${session.state === "waiting" ? "approval" : session.state === "working" ? "running" : "idle"}`} aria-hidden="true" />
                <ClaudeLogo />
                <span className="title"><Heading session={session} /></span>
                <span className={session.state === "waiting" || waiting ? "status attention" : "status"}>{waiting ? `${waiting} to answer` : externalStatusLine(session)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
    <h2 className="group-title">Moguri sessions</h2>
  </>;
}

/** The permission requests of external sessions that wait for an answer, for the Inbox. */
export function ExternalRequests({ snapshot, onOpen }: { snapshot: Snapshot; onOpen: (externalSessionId: string) => void }) {
  const waiting = waitingExternalApprovals(snapshot);
  if (!waiting.length) return null;
  return (
    <ul className="list" aria-label="External permission requests">
      {waiting.map((approval) => {
        const session = listed(snapshot).find((entry) => entry.id === approval.externalSessionId);
        return (
          <li key={approval.id} className="unread">
            <button className="row" onClick={() => onOpen(approval.externalSessionId)}>
              <span className="badge">Claude Code</span>
              <span className="title">{session ? externalSessionTitle(session) : "External session"}: allow {approval.tool}?</span>
              <time dateTime={approval.requestedAt}>{time(approval.requestedAt)}</time>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

type View = "chat" | "code" | "files" | "plan" | "insights";
/** The panes of a normal chat that Claude Code's transcript and folder can fill. The others come with taking the session over on the computer. */
const VIEWS: { id: View; label: ReactNode }[] = ([["chat", "Chat", "Comment"], ["code", "Code change", "PR"], ["files", "Files", "Files"], ["plan", "Plan", "Plan"], ["insights", "Insights", "Insights"]] as [View, string, IconName][])
  .map(([id, label, icon]) => ({ id, label: <><Icon name={icon} /> {label}</> }));

/** One external session as a normal chat, read from Claude Code's transcript on the computer. */
export function ExternalScreen({ client, origin, deviceId, snapshot, session, onBack }: { client: PhoneClient; origin: string; deviceId: string; snapshot: Snapshot; session: ExternalSession; onBack: () => void }) {
  const feed = useMemo(() => new ExternalChatFeed(session.id, async (page) => (await client.query({ type: "external.chat", id: session.id, ...page })).chat), [client, session.id]);
  const state = useSyncExternalStore(feed.subscribe, feed.getState), { chat } = state;
  // The transcript usually has something new when the session's state changes.
  useEffect(() => { void feed.refresh(); }, [feed, session.state, session.lastActivityAt]);
  const [resume] = useState(() => {
    try {
      return loadChatPosition(origin, deviceId, session.id);
    } catch (failure) {
      console.error("The place in this chat could not be read.", failure);
      return null;
    }
  });
  const [view, setView] = useState<View>("chat"), [turnsOpen, setTurnsOpen] = useState(false), [draft, setDraft] = useState(""), stop = useAction();
  const main = useRef<HTMLElement>(null), bar = useRef<HTMLDivElement>(null), live = session.state === "working" || session.state === "waiting";
  // The listener's state is not in the snapshot; without it an installed hook counts as reachable and the computer still refuses with the reason.
  const status = useRead("external-status", (signal) => client.query({ type: "external.status" }, signal));
  const actions = externalSessionActions(session, externalActionContext(snapshot, { phone: true, ...(status.value ? { status: status.value.status } : {}) }));
  const waiting = waitingExternalApprovals(snapshot, session.id), last = (snapshot.external?.actions ?? []).find((action) => action.externalSessionId === session.id);
  const { messages, turns, anchors } = useMemo(() => {
    const messages = externalMessages(chat?.turns ?? []), turns = externalTurns(snapshot.profileId, session.id, chat?.turns ?? [], messages);
    return { messages, turns, anchors: new Map(turns.map((turn) => [turn.messageId, turn.id])) };
  }, [snapshot.profileId, session.id, chat]);
  const scroll = useChatScroll({ active: view === "chat" && chat !== null, turns, messages, bar, content: main, resume, keep: (position) => saveChatPosition(origin, deviceId, session.id, position) });
  useLayoutEffect(() => { if (view !== "chat") document.documentElement.scrollTop = 0; }, [view]);
  return (
    <main ref={main} className="session external">
      <div ref={bar} className="top">
        <header className="bar">
          <IconButton icon="Back" label="Back to list" className="link" onClick={onBack} />
          <ClaudeLogo />
          <div className="heading">
            <h1><Heading session={session} /></h1>
            <p className="status">{externalStatusLine(session)}</p>
          </div>
          {view === "chat" && turns.length > 1 && <IconButton icon="Turns" label="Turns" onClick={() => setTurnsOpen(true)} />}
          {actions.stop.available && <IconButton icon="Stop" label="Stop" className="danger" disabled={stop.busy} onClick={() => void stop.run(() => client.command({ type: "external.stop", id: session.id }))} />}
        </header>
        {stop.error && <p className="error" role="alert">{stop.error}</p>}
        <Tabs label="Session views" selected={view} onSelect={setView} tabs={VIEWS} />
      </div>
      {view === "code" && <section aria-label="Local changes"><ChangesView id={session.id} live={live} read={(signal) => client.query({ type: "external.git", id: session.id, diff: true }, signal)} /></section>}
      {view === "files" && <section aria-label="Files"><FilesView id={session.id} list={(path, signal) => client.query({ type: "external.files", id: session.id, path }, signal)} open={(path, signal) => client.query({ type: "external.file", id: session.id, path }, signal)} /></section>}
      {view === "plan" && <section aria-label="Plan">{chat?.tasks?.length ? <><h2>Tasks</h2><PlanSteps steps={chat.tasks} /></> : <p className="empty">Claude Code has no task list in this session.</p>}</section>}
      {view === "insights" && <ExternalInsights client={client} snapshot={snapshot} session={session} chat={chat} />}
      {view === "chat" && <>
        <PaneStatus read={{ value: chat, error: state.error || null, loading: state.loading, reload: () => void feed.refresh() }} loading="Reading Claude Code's transcript…" />
        {chat && !messages.length && <p className="empty">This session has no messages yet.</p>}
        <Conversation snapshot={snapshot} session={{ id: session.id, turnId: null, messages }} anchors={anchors} reveal={scroll.reveal} earlier={chat?.nextBefore != null ? { busy: state.loadingEarlier, read: () => void feed.loadEarlier() } : null} />
        {waiting.map((approval) => <Request key={approval.id} client={client} approval={approval} available={actions.respond} />)}
        <Notes client={client} session={session} />
        {last?.diagnostic && <p className="hint">{sentLine(last)}</p>}
        <div className="chat-dock">
          <ChatJumps chat={scroll} />
          <Steer client={client} session={session} live={live} note={actions.note} prompt={actions.prompt} text={draft} onText={setDraft} onSent={scroll.toLatest} />
        </div>
        {turnsOpen && <TurnsSheet turns={turns} current={scroll.current} onClose={() => setTurnsOpen(false)} onChoose={(turn) => { setTurnsOpen(false); scroll.toTurn(turn); }} />}
      </>}
    </main>
  );
}

const sentLine = (action: ExternalAction): string => `${action.kind === "stop" ? "Stop" : "Prompt"} at ${time(action.startedAt)}: ${action.status === "started" ? "sending" :
  action.status === "unconfirmed" ? `outcome unknown${action.diagnostic ? ` (${action.diagnostic})` : ""}` : action.exitCode === 0 ? action.copied ? "sent; Claude Code continued in a copy" : "sent" : `failed${action.diagnostic ? ` (${action.diagnostic})` : ""}`}`;

/** What the session runs with, what its loaded transcript says it used, and what was answered and sent from Moguri. */
function ExternalInsights({ client, snapshot, session, chat }: { client: PhoneClient; snapshot: Snapshot; session: ExternalSession; chat: ExternalChat | null }) {
  const turns = chat?.turns ?? [], models = [...new Set(turns.flatMap((turn) => turn.models))], project = snapshot.projects.find((entry) => entry.id === session.projectId);
  const total = (key: "calls" | "inputTokens" | "outputTokens" | "cacheReadTokens") => turns.reduce((sum, turn) => sum + (turn.usage?.[key] ?? 0), 0).toLocaleString();
  const rows: [string, string][] = [["Status", externalStatusLine(session)], ["Kind", externalKindLabel(session)], ["Model", models.join(", ") || "Not observed"], ...(project ? [["Project", project.name] as [string, string]] : []), ["Folder", session.cwd],
    ...(chat?.branch ? [["Branch", chat.branch] as [string, string]] : []), ...(turns.some((turn) => turn.usage) ? [["Model calls", total("calls")], ["Input tokens", `${total("inputTokens")} (${total("cacheReadTokens")} cached)`], ["Output tokens", total("outputTokens")]] as [string, string][] : []),
    ...(chat?.contextTokens != null ? [["Context", `~${chat.contextTokens.toLocaleString()} tokens`] as [string, string]] : [])];
  const answered = (snapshot.external?.approvals ?? []).filter((approval) => approval.externalSessionId === session.id && approval.status !== "waiting").slice(0, 5);
  const sent = (snapshot.external?.actions ?? []).filter((action) => action.externalSessionId === session.id).slice(0, 5);
  return (
    <section aria-label="Insights">
      <dl className="facts">{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd className="path">{value}</dd></div>)}</dl>
      <p className="hint">{chat?.nextBefore != null ? "Tokens count the part of the transcript that is loaded, not the whole session. " : ""}{EXTERNAL_UNMETERED_NOTICE}</p>
      {session.adoptedSessionId && <p className="hint">This session was taken over into a Moguri chat on your computer. That chat is a copy; this session is unchanged.</p>}
      {answered.length > 0 && <><h2>Answered requests</h2><ul className="list closed" aria-label="Answered requests">{answered.map((approval) => <li key={approval.id} className="meta">{approval.tool}: {externalApprovalStatusLabel(approval)}</li>)}</ul></>}
      {sent.length > 0 && <><h2>Sent to this session</h2><ul className="list closed" aria-label="Sent to this session">{sent.map((action) => <li key={action.id} className="meta">{sentLine(action)}</li>)}</ul></>}
      <Activity client={client} session={session} />
    </section>
  );
}

/** One waiting permission request. The answer goes to that one tool call; no rule is saved and nothing else is allowed by it. */
function Request({ client, approval, available }: { client: PhoneClient; approval: ExternalApproval; available: ExternalActionAvailability }) {
  const { busy, error, run } = useAction();
  const respond = (allow: boolean) => void run(() => client.command({ type: "external.approval.respond", requestId: approval.id, allow }));
  return (
    <section className="card attention" aria-label="Permission request">
      <h2>Allow {approval.tool}?</h2>
      {approval.preview && <pre>{approval.preview}</pre>}
      <div className="actions">
        <button type="button" className="primary" disabled={busy || !available.available} onClick={() => respond(true)}>Allow once</button>
        <button type="button" disabled={busy || !available.available} onClick={() => respond(false)}>Deny</button>
      </div>
      <p className="hint">{available.reason ?? `Claude Code waits for Moguri until ${time(approval.expiresAt)}, then asks in its own terminal. This answers this one call only.`}</p>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

const KINDS: Record<ExternalActivity["kind"], string> = { session_start: "Started", prompt: "Prompt", tool: "Tool", permission: "Permission asked", notification: "Notice", stop: "Stopped to wait", session_end: "Ended" };
/** What the session did lately, as the short summaries the computer keeps. It never holds a full prompt, argument or result. */
function Activity({ client, session }: { client: PhoneClient; session: ExternalSession }) {
  const read = useRead(`${session.id}:external-activity`, (signal) => client.query({ type: "external.activity", id: session.id, limit: 50 }, signal));
  useWhile(session.state === "working" || session.state === "waiting", LIVE_MS, read.reload);
  const entries = read.value?.activity ?? [];
  return (
    <section aria-label="Activity">
      <h2>Recent activity</h2>
      <PaneStatus read={read} loading="Reading the activity…" />
      {read.value && !entries.length && <p className="empty">{session.source.hooked ? "Nothing was recorded yet." : "Activity shows once Moguri's hook is installed in Claude Code and the session does something."}</p>}
      <ol className="list activity">
        {entries.map((entry) => (
          <li key={entry.id} className={entry.outcome === "failed" ? "failed" : undefined}>
            <time dateTime={entry.at}>{time(entry.at)}</time> <strong>{entry.kind === "tool" && entry.tool ? entry.tool : KINDS[entry.kind]}</strong>{entry.outcome === "failed" && <span className="badge" data-tone="closed">Failed</span>}
            {entry.preview && <span className="preview"> {entry.preview}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Notes that wait for Claude Code to read them at its next stop or prompt. A waiting note can be taken back. */
function Notes({ client, session }: { client: PhoneClient; session: ExternalSession }) {
  const { busy, error, run } = useAction();
  if (!session.notes.length) return null;
  return (
    <section className="waiting-notes" aria-label="Waiting notes">
      <h2>Waiting notes</h2>
      <ul className="list">
        {session.notes.map((note) => (
          <li key={note.id} className="waiting-note"><p>{note.text}</p>
            <IconButton icon="Trash" label="Withdraw the note" className="link" disabled={busy} onClick={() => void run(() => client.command({ type: "external.note.withdraw", noteId: note.id }))} /></li>
        ))}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

/** The chat's one message box: a new prompt where Claude Code takes one, else a note Claude reads at its next stop. */
function Steer({ client, session, live, note, prompt, text, onText, onSent }: {
  client: PhoneClient; session: ExternalSession; live: boolean; note: ExternalActionAvailability; prompt: ExternalActionAvailability; text: string; onText: (text: string) => void; onSent: () => void;
}) {
  const { busy, error, run } = useAction();
  // A prompt to a session that still works can continue in a copy, so a note goes first there.
  const how = note.available && (live || !prompt.available) ? "note" : prompt.available ? "prompt" : null, limit = how === "prompt" ? EXTERNAL_LIMITS.promptBytes : EXTERNAL_LIMITS.noteBytes;
  const tooLong = new Blob([text]).size > limit;
  const send = () => void run(() => client.command(how === "prompt" ? { type: "external.prompt.send", id: session.id, text: text.trim() } : { type: "external.note.queue", id: session.id, text: text.trim() }))
    .then((sent) => { if (sent) { onText(""); onSent(); } });
  return (
    <section className="composer" aria-label="Message to Claude Code">
      <p className="hint">{how === "prompt" ? "Continues this background session with a new prompt." : how === "note" ? "Claude reads a note when it next stops or takes a prompt." : note.reason ?? prompt.reason}</p>
      <textarea aria-label="Message to Claude Code" placeholder={how === "prompt" ? "Send a new prompt" : "Leave a note"} rows={2} value={text} disabled={!how} onChange={(event) => onText(event.target.value)} />
      <div className="actions"><IconButton icon="Send" label={how === "prompt" ? "Send prompt" : "Queue note"} className="primary" disabled={busy || !how || !text.trim() || tooLong} onClick={send} /></div>
      {tooLong && <p className="error" role="alert">That is longer than {Math.round(limit / 1024)} KiB. Shorten it.</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
