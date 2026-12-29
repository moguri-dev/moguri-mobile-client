import { sentPromptText, type PublicMessage, type Session, type Snapshot } from "@moguri-dev/sdk";
import { useState } from "react";
import { attachmentName } from "../gateway/files.ts";
import { CopyButton } from "./CopyButton.tsx";
import { conversationItems, decisionTime, kupoDecisions, modelName, toolSummary, type KupoDecision } from "./model.ts";
import { RichText } from "./RichText.tsx";

const PAGE = 60;
const MAX_OUTPUT = 4000;

/**
 * The recent messages, with a button for earlier ones. `anchors` names the prompts a reader can jump to, by message ID, and `reveal` is a
 * message that has to be shown however early it is. `earlier` reads messages from before the first one, when the computer has more.
 */
export function Conversation({ snapshot, session, anchors, reveal = null, earlier = null }: {
  snapshot: Pick<Snapshot, "provider" | "routings">; session: Pick<Session, "id" | "turnId" | "messages">; anchors?: ReadonlyMap<string, string>; reveal?: string | null; earlier?: { busy: boolean; read: () => void } | null;
}) {
  const [limit, setLimit] = useState(PAGE);
  const items = conversationItems(session.messages, kupoDecisions(snapshot, session));
  const revealed = reveal === null ? -1 : items.findIndex((item) => item.kind === "message" && item.message.id === reveal);
  const shown = Math.max(limit, revealed < 0 ? 0 : items.length - revealed);
  return (
    <>
      {(items.length > shown || earlier) && <button className="link" disabled={earlier?.busy} onClick={() => { setLimit(shown + PAGE); if (items.length <= shown) earlier?.read(); }}>Show earlier messages</button>}
      <ol className="messages" aria-label="Conversation">
        {items.slice(-shown).map((item) => {
          if (item.kind === "tools") return <ToolSteps key={item.id} steps={item.steps} />;
          if (item.kind === "decision") return <Decision key={item.id} decision={item.decision} model={modelName(snapshot, item.decision.modelId)} />;
          const { message } = item, text = message.role === "user" ? sentPromptText(message) : message.text;
          return (
            <li key={message.id} className={`message ${message.role}`} data-conversation-anchor={anchors?.get(message.id)}>
              <RichText text={text} />
              {message.attachments && message.attachments.length > 0 && <p className="sent-attachments">Attached: {message.attachments.map(attachmentName).join(", ")}</p>}
              <div className="message-actions"><CopyButton className="link" text={text} label={message.role === "user" ? "Copy prompt" : "Copy message"} /></div>
            </li>
          );
        })}
      </ol>
    </>
  );
}

/** Which model decided how Kupo answered a turn, how long that took, and the computer's own warnings about it. */
function Decision({ decision, model }: { decision: KupoDecision; model: string }) {
  return (
    <li className="decision">
      <p className="hint">Kupo decided with {model} ({decision.location}) in {decisionTime(decision.latencyMs)}</p>
      {decision.warnings.map((warning) => <p key={warning.code} className="notice">{warning.message}</p>)}
    </li>
  );
}

function ToolSteps({ steps }: { steps: PublicMessage[] }) {
  const [open, setOpen] = useState(false);
  const running = steps.findLast((step) => step.outcome === "running");
  return (
    <li className="steps">
      <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>{running ? `Working: ${toolSummary(running)}` : `${steps.length} ${steps.length === 1 ? "step" : "steps"}`}</summary>
        {open && steps.map((step) => (
          <div key={step.id}>
            <p>{toolSummary(step)}</p>
            {step.text.trim() && <pre>{step.text.length > MAX_OUTPUT ? `…${step.text.slice(-MAX_OUTPUT)}` : step.text}</pre>}
          </div>
        ))}
      </details>
    </li>
  );
}
