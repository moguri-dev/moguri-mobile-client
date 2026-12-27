import { activeReviewRun, reviewNoteLocation, type ReviewNote, type ReviewPreview, type ReviewRun, type ReviewSeverity, type Snapshot } from "@moguri-dev/sdk";

/** A session's review notes: those still to act on first, in file and line order, then the sent and the resolved ones. */
export function sessionReviewNotes(snapshot: Pick<Snapshot, "reviewNotes">, sessionId: string): ReviewNote[] {
  const order: Record<ReviewNote["state"], number> = { open: 0, outdated: 0, sent: 1, resolved: 2 };
  return (snapshot.reviewNotes ?? []).filter((note) => note.sessionId === sessionId).sort((a, b) => order[a.state] - order[b.state] || Number(a.path === null) - Number(b.path === null) ||
    (a.path ?? "").localeCompare(b.path ?? "") || a.line - b.line || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
/** A session's review runs, the newest first. */
export const sessionReviewRuns = (snapshot: Pick<Snapshot, "reviewRuns">, sessionId: string): ReviewRun[] =>
  (snapshot.reviewRuns ?? []).filter((run) => run.sessionId === sessionId).sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id));

/** Notes that can still be sent to the agent: open ones, and outdated ones, which say that their lines changed. */
export const sendable = (note: Pick<ReviewNote, "state">): boolean => note.state === "open" || note.state === "outdated";

const AUTHORS: Record<ReviewNote["author"]["kind"], string> = { user: "You", "review-agent": "Review agent", "pull-request-check": "Failed check", "pull-request-thread": "Pull request review" };
const STATES: Record<ReviewNote["state"], string> = { open: "Open", sent: "Sent to the agent", resolved: "Resolved", outdated: "Outdated: these lines changed" };
export const SEVERITIES: Record<ReviewSeverity, string> = { blocker: "Blocker", issue: "Issue", suggestion: "Suggestion" };
export const noteAuthor = (note: Pick<ReviewNote, "author">): string => AUTHORS[note.author.kind];
export const noteState = (note: Pick<ReviewNote, "state">): string => STATES[note.state];
export const noteLocation = reviewNoteLocation;

export const usd = (value: number | null): string => value === null ? "cost unknown" : `about $${value.toFixed(value < 0.1 ? 4 : 2)}`;
const kib = (bytes: number) => `${(bytes / 1024).toFixed(1)} KiB`;
const count = (value: number, word: string) => `${value} ${word}${value === 1 ? "" : "s"}`;

/** What a review would send and cost, one fact per line, for the question before it starts. */
export function previewFacts(preview: ReviewPreview, modelName: (id: string) => string): [name: string, value: string][] {
  const bytes = preview.inputBytes;
  return [
    ["Change", preview.target.kind === "local" ? "This session's change" : `Pull request #${preview.target.number}`],
    ["Reviewer", preview.modelId ? modelName(preview.modelId) : "No model chosen"],
    ["Sent", `${kib(bytes.total)}: diff ${kib(bytes.diff)}, files ${kib(bytes.files)}, work item ${kib(bytes.workItem)}, rules ${kib(bytes.rules)}`],
    ["Cost", `${count(preview.requests, "request")}, ${preview.estimatedTokens === null ? "tokens unknown" : `about ${preview.estimatedTokens.toLocaleString("en-US")} tokens`}, ${usd(preview.estimatedUsd)}`],
  ];
}
/** What the review would lack or cut, each as one sentence. */
export function previewNotes(preview: ReviewPreview): string[] {
  const left = preview.truncation.omittedFiles;
  return [
    ...(preview.missing.includes("work-item") ? ["No work item is linked, so requirements will not be checked."] : []),
    ...(preview.missing.includes("repository-rules") ? ["The repository has no AGENTS.md or CONTRIBUTING.md to review against."] : []),
    ...(left.length ? [`Not sent in full, over the size bound: ${left.slice(0, 10).join(", ")}${left.length > 10 ? ` and ${left.length - 10} more` : ""}.`] : []),
    ...(preview.truncation.workItemBytes !== null ? ["The work item is over its bound and will be cut."] : []),
    ...(preview.truncation.rulesBytes !== null ? ["The repository rules are over their bound and will be cut."] : []),
  ];
}

const RUN_STATES: Record<ReviewRun["status"], string> = { running: "Running", finished: "Finished", stopped: "Stopped", failed: "Failed", interrupted: "Interrupted when Moguri stopped" };
/** One line for a run: how it ended and what it found. A run that did not finish is never worded as one that did. */
export function runLine(run: ReviewRun): string {
  if (activeReviewRun(run)) return "Running";
  if (run.status !== "finished") return RUN_STATES[run.status];
  return `${RUN_STATES.finished}: ${count(run.findings, "finding")}${run.dropped ? `, ${run.dropped} dropped for not matching the change` : ""}`;
}
export const REQUIREMENTS: Record<NonNullable<ReviewRun["result"]>["requirements"][number]["status"], string> = { met: "Met", partly: "Partly", missing: "Missing", "cannot-tell": "Cannot tell" };
