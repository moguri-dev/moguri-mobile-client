import { describeInterruption, isAskMoguriSession, isRepositoryCreationCall, sessionIndicator, sessionTitle, type Session, type SessionInterruption, type Snapshot, type UserQuestion } from "@moguri-dev/sdk";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { AgentCommands } from "./AgentCommands.tsx";
import { ASK_MOGURI_INTRO, ASK_MOGURI_STARTERS } from "./ask-moguri.ts";
import { ChatJumps, TurnsSheet } from "./ChatNavigation.tsx";
import { loadChatPosition, saveChatPosition } from "./chat-position.ts";
import { chatTurns, useChatScroll } from "./chat-scroll.ts";
import { Composer, type Fill } from "./Composer.tsx";
import { Conversation } from "./Conversation.tsx";
import { useAction } from "./hooks.ts";
import { Icon, IconButton, type IconName } from "./Icon.tsx";
import { describeTool, isBusy, openQuestions, sessionPlace } from "./model.ts";
import { Options } from "./Options.tsx";
import { CodeChange, WorkItem } from "./panes/GithubPanes.tsx";
import { SideChat } from "./panes/SideChat.tsx";
import { Files, Insights, Plan } from "./panes/WorkspacePanes.tsx";
import { Queue } from "./Queue.tsx";
import { isArchived } from "./session-lifecycle.ts";
import { RichText } from "./RichText.tsx";
import { SessionName } from "./SessionName.tsx";
import { optionRows, SessionControls } from "./SessionOptions.tsx";
import { Tabs } from "./Tabs.tsx";
import { Terminal } from "./Terminal.tsx";

type View = "chat" | "terminal" | "commands" | "code" | "files" | "plan" | "work" | "side" | "insights";
/** The desktop's session panes. Code and files need a repository, a work item needs one project, and a side chat cannot start another. */
function sessionViews(session: Session): { id: View; label: ReactNode }[] {
  const code = Boolean(session.projectId || session.repositories), views: [View, string, IconName, boolean][] = [
    ["chat", "Chat", "Comment", true], ["terminal", "Terminal", "Terminal", true], ["commands", "Agent commands", "Agent", true], ["code", "Code change", "PR", code], ["files", "Files", "Files", code],
    ["plan", "Plan", "Plan", true], ["work", "Work item", "Issue", Boolean(session.projectId)], ["side", "Side chat", "SideChat", session.kind === "agent"], ["insights", "Insights", "Insights", true],
  ];
  return views.filter(([, , , shown]) => shown).map(([id, label, icon]) => ({ id, label: <><Icon name={icon} /> {label}</> }));
}

export function SessionScreen({ client, origin, deviceId, snapshot, session, onBack, onOpenSession, onActions }: {
  client: PhoneClient; origin: string; deviceId: string; snapshot: Snapshot; session: Session; onBack: () => void; onOpenSession: (sessionId: string) => void;
  /** Opens the archive, restore and delete actions of this session. */
  onActions: (session: Session) => void;
}) {
  const indicator = sessionIndicator(session, snapshot);
  const stop = useAction();
  const main = useRef<HTMLElement>(null), bar = useRef<HTMLDivElement>(null);
  const questions = openQuestions(snapshot, session.id);
  const [view, setView] = useState<View>("chat"), views = sessionViews(session);
  const [fill, setFill] = useState<Fill | null>(null), archived = isArchived(session), writable = !session.readOnly && !archived;
  const { turns, anchors } = useMemo(() => {
    const turns = chatTurns(snapshot, session);
    return { turns, anchors: new Map(turns.map((turn) => [turn.messageId, turn.id])) };
  }, [snapshot, session]);
  const [turnsOpen, setTurnsOpen] = useState(false);
  const [resume] = useState(() => {
    try {
      return loadChatPosition(origin, deviceId, session.id);
    } catch (failure) {
      console.error("The place in this chat could not be read.", failure);
      return null;
    }
  });
  const chat = useChatScroll({ active: view === "chat", turns, messages: session.messages, bar, content: main, resume, keep: (position) => saveChatPosition(origin, deviceId, session.id, position) });
  useLayoutEffect(() => { if (view !== "chat") document.documentElement.scrollTop = 0; }, [view]);
  const pane = { client, session, snapshot, onOpenSession };
  return (
    <main ref={main} className="session">
      <div ref={bar} className="top">
        <header className="bar">
          <IconButton icon="Back" label="Back to list" className="link" onClick={onBack} />
          <div className="heading">
            <h1><SessionName project={sessionPlace(snapshot, session)} title={sessionTitle(session)} /></h1>
            <p className="status">{indicator.label}</p>
          </div>
          {view === "chat" && turns.length > 1 && <IconButton icon="Turns" label="Turns" onClick={() => setTurnsOpen(true)} />}
          <IconButton icon="More" label="Session actions" aria-haspopup="dialog" onClick={() => onActions(session)} />
          {isBusy(session) && (
            <IconButton icon="Stop" label={session.status === "stopping" ? "Stopping…" : "Stop"} className="danger" disabled={stop.busy || session.status === "stopping"}
              onClick={() => void stop.run(() => client.command({ type: "session.stop", sessionId: session.id }))} />
          )}
        </header>
        {stop.error && <p className="error" role="alert">{stop.error}</p>}
        <Tabs label="Session views" tabs={views} selected={view} onSelect={setView} />
      </div>
      {view === "terminal" && <Terminal client={client} snapshot={snapshot} session={session} />}
      {view === "commands" && <AgentCommands client={client} session={session} />}
      {view === "code" && <CodeChange {...pane} />}
      {view === "files" && <Files client={client} session={session} />}
      {view === "plan" && <Plan client={client} session={session} />}
      {view === "work" && <WorkItem {...pane} />}
      {view === "side" && <SideChat {...pane} />}
      {view === "insights" && <Insights session={session} snapshot={snapshot} />}
      {view === "chat" && <>
        {isAskMoguriSession(session) && !session.messages.length && <AskMoguriIntro onChoose={writable ? (text) => setFill({ text }) : null} />}
        <Conversation snapshot={snapshot} session={session} anchors={anchors} reveal={chat.reveal} />
        {session.pendingApproval && <ApprovalCard client={client} session={session} approval={session.pendingApproval} />}
        {questions.length > 0 && <Questions client={client} questions={questions} />}
        {session.interruption && !archived && <InterruptedNotice client={client} snapshot={snapshot} session={session} interruption={session.interruption} />}
        <Queue client={client} session={session} />
        <div className="chat-dock">
          <ChatJumps chat={chat} />
          {writable ? <Composer client={client} session={session} fill={fill} onSent={chat.toLatest} options={<SessionControls client={client} snapshot={snapshot} session={session} />} />
            : <div className="composer"><Options label="Session options" rows={optionRows(snapshot, session.controls)} /><p className="hint">{archived ? "This session is archived. Restore it from its actions to continue." : "This session is read-only."}</p></div>}
        </div>
        {turnsOpen && <TurnsSheet turns={turns} current={chat.current} onClose={() => setTurnsOpen(false)} onChoose={(turn) => { setTurnsOpen(false); chat.toTurn(turn); }} />}
      </>}
    </main>
  );
}

/** What an empty Ask Moguri chat is for, in the desktop's words. A starter only fills the composer; the user edits and sends it. */
function AskMoguriIntro({ onChoose }: { onChoose: ((prompt: string) => void) | null }) {
  return (
    <section className="ask-moguri" aria-label="Ask Moguri">
      <h2>Ask Moguri anything</h2>
      <p>{ASK_MOGURI_INTRO}{onChoose ? " Pick a starter to draft a prompt." : ""}</p>
      {onChoose && ASK_MOGURI_STARTERS.map((group) => (
        <div key={group.title} role="group" aria-label={group.title}>
          <h3>{group.title}</h3>
          <div className="starters">{group.starters.map((starter) => <button key={starter.label} type="button" onClick={() => onChoose(starter.prompt)}>{starter.label}</button>)}</div>
        </div>
      ))}
    </section>
  );
}

/** Work that a quit, a restart or a usage limit stopped. Continue asks the agent to pick it up; dismissing the reminder is done on the computer. */
function InterruptedNotice({ client, snapshot, session, interruption }: { client: PhoneClient; snapshot: Snapshot; session: Session; interruption: SessionInterruption }) {
  const { busy, error, run } = useAction();
  return (
    <section className="card attention" aria-label="Interrupted work">
      <h2>Interrupted work</h2>
      <p>{describeInterruption(interruption, snapshot.settings.values.interactions?.continueAfterLimit !== false)}. Continue asks the agent to check where it left off first.</p>
      <div className="actions"><button type="button" className="primary" disabled={busy} onClick={() => void run(() => client.command({ type: "session.continue", sessionId: session.id }))}>Continue</button></div>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

export function ApprovalCard({ client, session, approval }: { client: PhoneClient; session: Session; approval: NonNullable<Session["pendingApproval"]> }) {
  const { busy, error, run } = useAction();
  const respond = (allow: boolean) => void run(() => client.command({ type: "approval.respond", sessionId: session.id, approvalId: approval.id, allow }));
  const denyOnly = isRepositoryCreationCall(approval.call);
  return (
    <section className="card attention" aria-label="Approval needed">
      <h2>Allow {approval.call.name}?</h2>
      <pre>{describeTool(approval.call)}</pre>
      {approval.recommendation && <p className="hint">Advice (not a decision): {approval.recommendation}</p>}
      <div className="actions">
        {!denyOnly && <button className="primary" disabled={busy} onClick={() => respond(true)}>Allow once</button>}
        <button disabled={busy} onClick={() => respond(false)}>Deny</button>
      </div>
      <p className="hint">{denyOnly ? "Creating a repository can only be approved on your computer. You can deny it here."
        : "Saving a lasting permission rule is only possible on your computer."}</p>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

type Choice = { text: string; other?: true } | { skip: true };

function Questions({ client, questions }: { client: PhoneClient; questions: UserQuestion[] }) {
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const { busy, error, run } = useAction();
  const batchId = questions[0]?.batch?.id;
  const group = batchId ? questions.filter((question) => question.batch?.id === batchId) : questions.slice(0, 1);
  const ready = group.every((question) => choices[question.id]);
  const choose = (id: string, choice: Choice) => setChoices((current) => ({ ...current, [id]: choice }));
  const submit = () => void run(async () => {
    if (batchId) {
      await client.command({ type: "question.answer_batch", batchId, answers: group.map((question) => {
        const choice = choices[question.id]!;
        return "skip" in choice ? { questionId: question.id, expectedRevision: question.revision, skip: true as const }
          : { questionId: question.id, expectedRevision: question.revision, text: choice.text, ...(choice.other ? { other: true as const } : {}) };
      }) });
    } else {
      const question = group[0]!, choice = choices[question.id]!;
      await client.command("skip" in choice ? { type: "question.answer", questionId: question.id, expectedRevision: question.revision, skip: true }
        : { type: "question.answer", questionId: question.id, expectedRevision: question.revision, text: choice.text, ...(choice.other ? { other: true as const } : {}) });
    }
    setChoices({});
  });
  return (
    <section className="card attention" aria-label="Questions">
      {group.map((question) => {
        const choice = choices[question.id];
        return (
          <fieldset key={question.id}>
            <legend><RichText text={question.question} /></legend>
            {question.choices.map((option) => (
              <label key={option} className="choice">
                <input type="radio" name={question.id} checked={!!choice && "text" in choice && !choice.other && choice.text === option} onChange={() => choose(question.id, { text: option })} />
                {option}{question.recommendation?.choice === option && <span className="badge" title={question.recommendation.reason}>Suggested (advice)</span>}
              </label>
            ))}
            {question.allowFreeform && (
              <input aria-label="Your own answer" placeholder="Or type your own answer"
                value={choice && "text" in choice && (choice.other || !question.choices.length) ? choice.text : ""}
                onChange={(event) => event.target.value ? choose(question.id, { text: event.target.value, ...(question.choices.length ? { other: true as const } : {}) }) : setChoices(({ [question.id]: _, ...rest }) => rest)} />
            )}
            <button className="link" onClick={() => choose(question.id, { skip: true })}>{choice && "skip" in choice ? "Skipped" : "Skip"}</button>
          </fieldset>
        );
      })}
      <button className="primary" disabled={busy || !ready} onClick={submit}>{group.length > 1 ? "Send answers" : "Send answer"}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
