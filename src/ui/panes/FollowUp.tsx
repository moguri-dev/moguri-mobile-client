import { PR_ACTION_LABELS, prActionPrompt, type PrAction, type Session } from "@moguri-dev/sdk";
import { useState } from "react";
import type { PhoneClient } from "../../gateway/client.ts";
import { useAction, useRead } from "../hooks.ts";
import { relativeTime } from "./github-text.ts";
import { PaneStatus } from "./PaneStatus.tsx";

/** Address code review, fix conflicts and fix CI. Each one queues an ordinary prompt in this session, with its usual approvals. */
export function FollowUp({ client, session, url }: { client: PhoneClient; session: Session; url: string }) {
  const read = useRead(`${session.id}:${url}:status`, async (signal) => (await client.query({ type: "session.pr_status", sessionId: session.id, url }, signal)).status);
  const action = useAction(), [queued, setQueued] = useState<string | null>(null), status = read.value;
  const start = ({ kind }: PrAction) => void action.run(async () => {
    if (!status) return;
    setQueued(null);
    await client.command({ type: "workflow.start", sessionId: session.id, kind, prompt: prActionPrompt(status, kind) });
    setQueued(`"${PR_ACTION_LABELS[kind]}" is queued in this session.`);
  });
  return (
    <section className="card" aria-label="Follow-up">
      <h2>Follow-up</h2>
      <PaneStatus read={read} loading="Checking what is needed…" />
      {status && <>
        <p className="hint">Checked {relativeTime(status.checkedAt)}: {status.totalChecks} checks, {status.failedChecks.length} failing, {status.runningChecks} running.</p>
        <ul className="follow-up">{status.actions.map((entry) => (
          <li key={entry.kind}><button type="button" disabled={action.busy || !entry.available || session.status === "archived"} onClick={() => start(entry)}>{PR_ACTION_LABELS[entry.kind]}</button><span className="hint">{entry.reason}</span></li>
        ))}</ul>
        <button type="button" className="link" disabled={read.loading} onClick={read.reload}>Check again</button>
      </>}
      {queued && <p className="hint" role="status">{queued}</p>}
      {action.error && <p className="error" role="alert">{action.error}</p>}
    </section>
  );
}
