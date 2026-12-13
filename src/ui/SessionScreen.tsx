import { DraftEditor, sessionIndicator, sessionTitle, type Session, type Snapshot, type UserQuestion } from "@moguri-dev/sdk";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { PhoneClient } from "../gateway/client.ts";
import { sendPrompt } from "../gateway/send.ts";
import { AgentCommands } from "./AgentCommands.tsx";
import { Conversation } from "./Conversation.tsx";
import { useAction } from "./hooks.ts";
import { describeTool, isBusy, openQuestions, projectName } from "./model.ts";
import { Queue } from "./Queue.tsx";
import { RichText } from "./RichText.tsx";
import { SessionName } from "./SessionName.tsx";
import { Terminal } from "./Terminal.tsx";

export function SessionScreen({ client, snapshot, session, onBack }: { client: PhoneClient; snapshot: Snapshot; session: Session; onBack: () => void }) {
  const indicator = sessionIndicator(session, snapshot);
  const stop = useAction();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView?.({ block: "end" }); }, [session.messages.length]);
  const questions = openQuestions(snapshot, session.id);
  const [view, setView] = useState<"chat" | "terminal" | "commands">("chat");
  return (
    <main className="session">
      <header className="bar">
        <button className="link" onClick={onBack} aria-label="Back to list">‹ Back</button>
        <div className="heading">
          <h1><SessionName project={projectName(snapshot, session)} title={sessionTitle(session)} /></h1>
          <p className="status">{indicator.label}</p>
        </div>
        {isBusy(session) && (
          <button className="danger" disabled={stop.busy || session.status === "stopping"} onClick={() => void stop.run(() => client.command({ type: "session.stop", sessionId: session.id }))}>
            {session.status === "stopping" ? "Stopping…" : "Stop"}
          </button>
        )}
      </header>
      {stop.error && <p className="error" role="alert">{stop.error}</p>}
      <nav className="tabs" role="tablist" aria-label="Session views">
        <button role="tab" aria-selected={view === "chat"} onClick={() => setView("chat")}>Chat</button>
        <button role="tab" aria-selected={view === "terminal"} onClick={() => setView("terminal")}>Terminal</button>
        <button role="tab" aria-selected={view === "commands"} onClick={() => setView("commands")}>Agent commands</button>
      </nav>
      {view === "terminal" && <Terminal client={client} snapshot={snapshot} session={session} />}
      {view === "commands" && <AgentCommands client={client} session={session} />}
      {view === "chat" && <>
        <Conversation messages={session.messages} />
        <div ref={end} />
        {session.pendingApproval && <ApprovalCard client={client} session={session} approval={session.pendingApproval} />}
        {questions.length > 0 && <Questions client={client} questions={questions} />}
        <Queue client={client} session={session} />
        {session.readOnly || session.status === "archived" ? <p className="hint">This session is read-only.</p> : <Composer client={client} session={session} />}
      </>}
    </main>
  );
}

function ApprovalCard({ client, session, approval }: { client: PhoneClient; session: Session; approval: NonNullable<Session["pendingApproval"]> }) {
  const { busy, error, run } = useAction();
  const respond = (allow: boolean) => void run(() => client.command({ type: "approval.respond", sessionId: session.id, approvalId: approval.id, allow }));
  return (
    <section className="card attention" aria-label="Approval needed">
      <h2>Allow {approval.call.name}?</h2>
      <pre>{describeTool(approval.call)}</pre>
      {approval.recommendation && <p className="hint">Advice (not a decision): {approval.recommendation}</p>}
      <div className="actions">
        <button className="primary" disabled={busy} onClick={() => respond(true)}>Allow once</button>
        <button disabled={busy} onClick={() => respond(false)}>Deny</button>
      </div>
      <p className="hint">Saving a lasting permission rule is only possible on your computer.</p>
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

function Composer({ client, session }: { client: PhoneClient; session: Session }) {
  // One editor per session; the SDK editor guards concurrent desktop edits and never resends an unconfirmed prompt.
  const editor = useMemo(() => new DraftEditor(client, session.id, session.draft), [client, session.id]);
  useEffect(() => () => {
    // Leaving within the autosave delay would otherwise drop the last words typed.
    editor.flush().catch((failure: unknown) => console.error("The draft could not be saved while leaving the session.", failure));
    editor.dispose();
  }, [editor]);
  useEffect(() => { editor.receive(session.draft); }, [editor, session.draft]);
  const state = useSyncExternalStore(editor.subscribe, editor.getState);
  const { busy, error, run } = useAction();
  const busySession = isBusy(session);
  const send = (delivery: "auto" | "steer" | "queue") => void run(() => sendPrompt(client, editor, delivery));
  const empty = !state.text.trim();
  return (
    <section className="composer" aria-label="Composer">
      <textarea value={state.text} onChange={(event) => editor.edit(event.target.value)} placeholder={busySession ? "Steer or queue a prompt" : "Message Moguri"} rows={3} aria-label="Prompt" />
      <div className="actions">
        {busySession ? (
          <>
            <button className="primary" disabled={busy || empty} onClick={() => send("steer")}>Steer</button>
            <button disabled={busy || empty} onClick={() => send("queue")}>Queue</button>
          </>
        ) : <button className="primary" disabled={busy || empty} onClick={() => send("auto")}>Send</button>}
      </div>
      {busy && <p className="hint" role="status">Sending…</p>}
      {state.conflict && (
        <p className="error" role="alert">{state.error} <button className="link" onClick={() => editor.reload()}>Use theirs</button> <button className="link" onClick={() => void editor.keepMine()}>Keep mine</button></p>
      )}
      {!state.conflict && (error ?? state.error) && <p className="error" role="alert">{error ?? state.error}</p>}
    </section>
  );
}
