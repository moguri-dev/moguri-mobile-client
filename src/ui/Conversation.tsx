import { sentPromptText, type PublicMessage } from "@moguri-dev/sdk";
import { useState } from "react";
import { conversationItems, toolSummary } from "./model.ts";
import { RichText } from "./RichText.tsx";

const PAGE = 60;
const MAX_OUTPUT = 4000;

export function Conversation({ messages }: { messages: readonly PublicMessage[] }) {
  const [limit, setLimit] = useState(PAGE);
  const items = conversationItems(messages);
  return (
    <>
      {items.length > limit && <button className="link" onClick={() => setLimit(limit + PAGE)}>Show earlier messages</button>}
      <ol className="messages" aria-label="Conversation">
        {items.slice(-limit).map((item) => item.kind === "tools" ? <ToolSteps key={item.id} steps={item.steps} /> : (
          <li key={item.message.id} className={`message ${item.message.role}`}>
            <RichText text={item.message.role === "user" ? sentPromptText(item.message) : item.message.text} />
          </li>
        ))}
      </ol>
    </>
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
