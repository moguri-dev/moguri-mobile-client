import { EXTERNAL_LIMITS, EXTERNAL_UNMETERED_NOTICE, ExternalChatFeed, externalActionContext, externalAnswerProblem, externalApprovalStatusLabel, externalFollowed, externalKindLabel, externalMessageHint, externalSessionActions, externalSessionsEnabled, externalSessionTitle,
  externalStatusLine, waitingExternalApprovals, type ExternalAction, type ExternalActionAvailability, type ExternalActivity, type ExternalApproval, type ExternalChat, type ExternalQuestion, type ExternalQuestionAnswer, type ExternalSession, type Snapshot } from "@moguri-dev/sdk";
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

/** Whether the home screen has anything to show about Claude Code sessions started outside Moguri. */
export const hasExternal = (snapshot: Pick<Snapshot, "external" | "settings">): boolean => externalSessionsEnabled(snapshot.settings.values) || (snapshot.external?.sessions.length ?? 0) > 0;
/** Sessions that still run somewhere, as the computer sorts them: the ones that wait for the user first. */
const listed = (snapshot: Pick<Snapshot, "external">): ExternalSession[] => snapshot.external?.sessions ?? [];

/** Claude Code sessions the computer watches but does not own, with the ones that need an answer on top. */
export function ExternalList({ snapshot, onOpen }: { snapshot: Snapshot; onOpen: (externalSessionId: string) => void }) {
  const sessions = listed(snapshot), { external } = snapshot;
  return (
    <section aria-label="External sessions">
      <p className="hint">Claude Code sessions started outside Moguri. Moguri watches them but does not own them: no budget, cap or Moguri approval rule applies to them.</p>
      {!externalSessionsEnabled(snapshot.settings.values) && <p className="notice" role="status">External sessions are turned off on your computer, so this list no longer changes.</p>}
      {external?.watch && external.watch.status !== "ok" && <p className="notice" role="status">Your computer cannot list Claude Code sessions right now{external.watch.diagnostic ? `: ${external.watch.diagnostic}` : "."}</p>}
      {external && !external.hooks?.installed && <p className="hint">Moguri's hook is not installed in Claude Code, so sessions can be watched but not answered or sent a message. Install it in Moguri on your computer.</p>}
      {!sessions.length && <p className="empty">No Claude Code session is running outside Moguri.</p>}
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
  );
}

/** The permission requests and questions of external sessions that wait for an answer, for the Inbox. */
export function ExternalRequests({ snapshot, onOpen }: { snapshot: Snapshot; onOpen: (externalSessionId: string) => void }) {
  const waiting = waitingExternalApprovals(snapshot);
  if (!waiting.length) return null;
  return (
    <ul className="list" aria-label="External requests">
      {waiting.map((approval) => {
        const session = listed(snapshot).find((entry) => entry.id === approval.externalSessionId);
        return (
          <li key={approval.id} className="unread">
            <button className="row" onClick={() => onOpen(approval.externalSessionId)}>
              <span className="badge">Claude Code</span>
              <span className="title">{session ? externalSessionTitle(session) : "External session"}: {approval.questions ? approval.questions[0]?.question : `allow ${approval.tool}?`}</span>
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
  const [view, setView] = useState<View>("chat"), [turnsOpen, setTurnsOpen] = useState(false), [draft, setDraft] = useState(""), stop = useAction(), follow = useAction(), followed = externalFollowed(session, snapshot.settings.values);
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
          <IconButton icon={followed ? "Following" : "Follow"} label="Notify me about this session" aria-pressed={followed} disabled={follow.busy} onClick={() => void follow.run(() => client.command({ type: "external.follow", id: session.id, follow: !followed }))} />
          {actions.stop.available && <IconButton icon="Stop" label="Stop" className="danger" disabled={stop.busy} onClick={() => void stop.run(() => client.command({ type: "external.stop", id: session.id }))} />}
        </header>
        {(stop.error ?? follow.error) && <p className="error" role="alert">{stop.error ?? follow.error}</p>}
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
        {waiting.map((approval) => approval.questions ? <Questions key={approval.id} client={client} approval={approval} questions={approval.questions} available={actions.respond} />
          : <Request key={approval.id} client={client} approval={approval} available={actions.respond} />)}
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

const pick = (question: ExternalQuestion, answer: ExternalQuestionAnswer, option: number): ExternalQuestionAnswer => !question.multiSelect ? { choices: [option] }
  : { ...answer, choices: answer.choices.includes(option) ? answer.choices.filter((entry) => entry !== option) : [...answer.choices, option].sort((left, right) => left - right) };
const write = (question: ExternalQuestion, answer: ExternalQuestionAnswer, text: string): ExternalQuestionAnswer => ({ choices: question.multiSelect || !text ? answer.choices : [], ...(text ? { text } : {}) });

/** What Claude Code asks the user, as the same form a Moguri chat's questions have. A question left empty is skipped. */
function Questions({ client, approval, questions, available }: { client: PhoneClient; approval: ExternalApproval; questions: ExternalQuestion[]; available: ExternalActionAvailability }) {
  const [answers, setAnswers] = useState<ExternalQuestionAnswer[]>(() => questions.map(() => ({ choices: [] })));
  const { busy, error, run } = useAction();
  const change = (index: number, answer: ExternalQuestionAnswer) => setAnswers((current) => current.map((entry, at) => at === index ? answer : entry));
  const sent = answers.map(({ choices, text }) => ({ choices, ...(text?.trim() ? { text: text.trim() } : {}) }));
  const answered = sent.some((answer) => answer.choices.length > 0 || answer.text), problem = answered ? externalAnswerProblem(questions, sent) : null;
  return (
    <section className="card attention" aria-label="Questions">
      {questions.map((question, index) => {
        const answer = answers[index]!;
        return (
          <fieldset key={index} disabled={busy || !available.available}>
            <legend>{question.question}</legend>
            {question.multiSelect && <p className="hint">You can choose more than one.</p>}
            {question.options.map((option, at) => (
              <label key={at} className="choice">
                <input type={question.multiSelect ? "checkbox" : "radio"} name={`${approval.id}-${index}`} checked={answer.choices.includes(at)} onChange={() => change(index, pick(question, answer, at))} />
                <span>{option.label}{option.description && <small>{option.description}</small>}</span>
              </label>
            ))}
            <input aria-label={questions.length > 1 ? `Your own answer to: ${question.question}` : "Your own answer"} placeholder={question.options.length ? "Or type your own answer" : "Your answer"} value={answer.text ?? ""}
              onChange={(event) => change(index, write(question, answer, event.target.value))} />
          </fieldset>
        );
      })}
      <div className="actions">
        <button type="button" className="primary" disabled={busy || !available.available || !answered || problem !== null} onClick={() => void run(() => client.command({ type: "external.question.answer", requestId: approval.id, answers: sent }))}>{questions.length > 1 ? "Send answers" : "Send answer"}</button>
        <button type="button" disabled={busy || !available.available} onClick={() => void run(() => client.command({ type: "external.approval.respond", requestId: approval.id, allow: false }))}>Don't answer</button>
      </div>
      <p className="hint">{available.reason ?? `Claude Code waits for Moguri until ${time(approval.expiresAt)}, then asks in its own terminal.`}</p>
      {(error ?? problem) && <p className="error" role="alert">{error ?? problem}</p>}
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

/** Messages Claude Code has not read yet. A waiting one can be taken back. */
function Notes({ client, session }: { client: PhoneClient; session: ExternalSession }) {
  const { busy, error, run } = useAction();
  if (!session.notes.length) return null;
  return (
    <section className="waiting-notes" aria-label="Waiting messages">
      <h2>Waiting messages</h2>
      <ul className="list">
        {session.notes.map((note) => (
          <li key={note.id} className="waiting-note"><p>{note.text}</p>
            <IconButton icon="Trash" label="Withdraw the message" className="link" disabled={busy} onClick={() => void run(() => client.command({ type: "external.note.withdraw", noteId: note.id }))} /></li>
        ))}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

/** The chat's one message box: a new prompt where Claude Code takes one, else a message that steers, wakes or waits. */
function Steer({ client, session, live, note, prompt, text, onText, onSent }: {
  client: PhoneClient; session: ExternalSession; live: boolean; note: ExternalActionAvailability; prompt: ExternalActionAvailability; text: string; onText: (text: string) => void; onSent: () => void;
}) {
  const { busy, error, run } = useAction();
  // A prompt to a session that still works can continue in a copy, so the message goes through the hook there.
  const how = note.available && (live || !prompt.available) ? "note" : prompt.available ? "prompt" : null, limit = how === "prompt" ? EXTERNAL_LIMITS.promptBytes : EXTERNAL_LIMITS.noteBytes;
  const tooLong = new Blob([text]).size > limit;
  const send = () => void run(() => client.command(how === "prompt" ? { type: "external.prompt.send", id: session.id, text: text.trim() } : { type: "external.note.queue", id: session.id, text: text.trim() }))
    .then((sent) => { if (sent) { onText(""); onSent(); } });
  return (
    <section className="composer" aria-label="Message to Claude Code">
      <p className="hint">{how ? externalMessageHint(how === "note" ? { ...session, background: false } : session) : note.reason ?? prompt.reason}</p>
      <textarea aria-label="Message to Claude Code" placeholder={how === "prompt" ? "Send a new prompt" : live ? "Steer Claude" : "Send a message"} rows={2} value={text} disabled={!how} onChange={(event) => onText(event.target.value)} />
      <div className="actions"><IconButton icon="Send" label={how === "prompt" ? "Send prompt" : "Send message"} className="primary" disabled={busy || !how || !text.trim() || tooLong} onClick={send} /></div>
      {tooLong && <p className="error" role="alert">That is longer than {Math.round(limit / 1024)} KiB. Shorten it.</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
