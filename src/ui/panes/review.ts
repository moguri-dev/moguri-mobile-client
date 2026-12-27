import { activeReviewRun, ownedByPullRequest, reviewNoteLocation, type ReviewNote, type ReviewPreview, type ReviewPullRequestState, type ReviewRun, type ReviewSeverity, type Snapshot } from "@moguri-dev/sdk";
import type { ItemTone } from "./github-text.ts";

/** Whose notes and reviews these are: a chat's, or those of a pull request of a project, which need no chat (protocol 146). */
export type ReviewOwner = { sessionId: string } | { projectId: string; pullRequest: number };
export const ownerKey = (owner: ReviewOwner): string => "sessionId" in owner ? owner.sessionId : `${owner.projectId}#${owner.pullRequest}`;
const owns = (owner: ReviewOwner, value: ReviewNote | ReviewRun): boolean =>
  "sessionId" in owner ? value.sessionId === owner.sessionId : ownedByPullRequest(value, owner.projectId, owner.pullRequest);

const PULL_REQUEST_REVIEW_PROTOCOL = 146;
/** Whether the computer reviews a pull request that has no chat. An older one would refuse every command of it. */
export const reviewsPullRequests = (computerProtocol: number): boolean => computerProtocol >= PULL_REQUEST_REVIEW_PROTOCOL;

/** The owner's review notes: those still to act on first, in file and line order, then the sent and the resolved ones. */
export function reviewNotes(snapshot: Pick<Snapshot, "reviewNotes">, owner: ReviewOwner): ReviewNote[] {
  const order: Record<ReviewNote["state"], number> = { open: 0, outdated: 0, sent: 1, resolved: 2 };
  return (snapshot.reviewNotes ?? []).filter((note) => owns(owner, note)).sort((a, b) => order[a.state] - order[b.state] || Number(a.path === null) - Number(b.path === null) ||
    (a.path ?? "").localeCompare(b.path ?? "") || a.line - b.line || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
/** The owner's review runs, the newest first. */
export const reviewRuns = (snapshot: Pick<Snapshot, "reviewRuns">, owner: ReviewOwner): ReviewRun[] =>
  (snapshot.reviewRuns ?? []).filter((run) => owns(owner, run)).sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id));

/** Notes that can still be sent to the agent: open ones, and outdated ones, which say that their lines changed. */
export const sendable = (note: Pick<ReviewNote, "state">): boolean => note.state === "open" || note.state === "outdated";

const AUTHORS: Record<ReviewNote["author"]["kind"], string> = { user: "You", "review-agent": "Review agent", "pull-request-check": "Failed check", "pull-request-thread": "Pull request review" };
const STATES: Record<ReviewNote["state"], string> = { open: "Open", sent: "Sent to the agent", resolved: "Resolved", outdated: "Outdated: these lines changed" };
export const SEVERITIES: Record<ReviewSeverity, string> = { blocker: "Blocker", issue: "Issue", suggestion: "Suggestion" };
export const noteAuthor = (note: Pick<ReviewNote, "author">): string => AUTHORS[note.author.kind];
/** A pull request's note is outdated by a new commit, not by an edit of its lines. */
export const noteState = (note: Pick<ReviewNote, "state" | "sessionId">): string =>
  note.state === "outdated" && note.sessionId === null ? "Outdated: written on another commit" : STATES[note.state];
export const noteLocation = reviewNoteLocation;

export const usd = (value: number | null): string => value === null ? "cost unknown" : `about $${value.toFixed(value < 0.1 ? 4 : 2)}`;
export const kib = (bytes: number) => `${(bytes / 1024).toFixed(1)} KiB`;
export const count = (value: number, word: string) => `${value} ${word}${value === 1 ? "" : "s"}`;

/** What a review would send and cost, one fact per line, for the question before it starts. */
export function previewFacts(preview: ReviewPreview, modelName: (id: string) => string): [name: string, value: string][] {
  const bytes = preview.inputBytes;
  return [
    ["Change", preview.target.kind === "local" ? "This session's change" : `Pull request #${preview.target.number}${preview.pullRequest ? ` at ${shortSha(preview.target.headSha)}` : ""}`],
    ...(preview.workItems?.length ? [["Work items", preview.workItems.map((item) => item.title).join("; ")] satisfies [string, string]] : []),
    ["Reviewer", preview.modelId ? modelName(preview.modelId) : "No model chosen"],
    ["Sent", `${kib(bytes.total)}: diff ${kib(bytes.diff)}, files ${kib(bytes.files)}, work item ${kib(bytes.workItem)}, rules ${kib(bytes.rules)}`],
    ["Cost", `${count(preview.requests, "request")}, ${preview.estimatedTokens === null ? "tokens unknown" : `about ${preview.estimatedTokens.toLocaleString("en-US")} tokens`}, ${usd(preview.estimatedUsd)}`],
  ];
}
const listed = (paths: readonly string[]) => `${paths.slice(0, 10).join(", ")}${paths.length > 10 ? ` and ${paths.length - 10} more` : ""}`;
/** What the review would lack or cut, each as one sentence. `picked` are the files the user chose, or null for the whole change. */
export function previewNotes(preview: ReviewPreview, picked: readonly string[] | null = null): string[] {
  // A pull request's review also names the files the user did not pick; the reviewer sees nothing of their change.
  const { omittedFiles, unseenFiles = [] } = preview.truncation, out = picked && preview.pullRequest ? omittedFiles.filter((path) => !picked.includes(path)) : [];
  const left = omittedFiles.filter((path) => !out.includes(path) && !unseenFiles.includes(path));
  return [
    ...(preview.missing.includes("work-item") ? ["No work item is linked, so requirements will not be checked."] : []),
    ...(preview.missing.includes("repository-rules") ? ["The repository has no AGENTS.md or CONTRIBUTING.md to review against."] : []),
    ...(preview.skippedWorkItems ?? []).map((reason) => `Skipped as a work item: ${reason}`),
    ...(left.length ? [`Not sent in full, over the size bound: ${listed(left)}.`] : []),
    ...(out.length ? [`Left out, because you did not pick them: ${listed(out)}.`] : []),
    ...(unseenFiles.length ? [`Not reviewed, because GitHub shows no text change for them: ${listed(unseenFiles)}.`] : []),
    ...(preview.truncation.workItemBytes !== null ? ["The work item is over its bound and will be cut."] : []),
    ...(preview.truncation.rulesBytes !== null ? ["The repository rules are over their bound and will be cut."] : []),
  ];
}

const RUN_STATES: Record<ReviewRun["status"], string> = { running: "Running", finished: "Finished", stopped: "Stopped", failed: "Failed", interrupted: "Interrupted when Moguri stopped" };
/** What a run's reviewer did not see, or null when it saw everything. */
export function runGaps(run: Pick<ReviewRun, "sessionId" | "truncation">): string | null {
  const { omittedFiles, unseenFiles = [], workItemBytes, rulesBytes } = run.truncation;
  const gaps = [
    ...(omittedFiles.length ? [`${count(omittedFiles.length, "file")} ${run.sessionId === null ? "left out or " : ""}only as their changed lines`] : []),
    ...(unseenFiles.length ? [`${count(unseenFiles.length, "file")} without a text change on GitHub`] : []),
    ...(workItemBytes !== null ? ["the work item was cut"] : []), ...(rulesBytes !== null ? ["the repository rules were cut"] : []),
  ];
  return gaps.length ? `The reviewer did not see everything: ${gaps.join(", ")}.` : null;
}
/** One line for a run: how it ended and what it found. A run that did not finish is never worded as one that did. */
export function runLine(run: ReviewRun): string {
  if (activeReviewRun(run)) return "Running";
  if (run.status !== "finished") return RUN_STATES[run.status];
  return `${RUN_STATES.finished}: ${count(run.findings, "finding")}${run.dropped ? `, ${run.dropped} dropped for not matching the change` : ""}`;
}
export const REQUIREMENTS: Record<NonNullable<ReviewRun["result"]>["requirements"][number]["status"], string> = { met: "Met", partly: "Partly", missing: "Missing", "cannot-tell": "Cannot tell" };

export const shortSha = (sha: string): string => sha.slice(0, 7);
const PULL_STATES: Record<ReviewPullRequestState["state"], { tone?: ItemTone; label: string }> = {
  open: { tone: "open", label: "Open" }, closed: { tone: "closed", label: "Closed" }, merged: { tone: "merged", label: "Merged" }, unknown: { label: "State unknown" },
};
export const pullState = (state: Pick<ReviewPullRequestState, "state">) => PULL_STATES[state.state];
/** Why the pull request cannot be reviewed now, or null when it can. */
export function reviewBlocked({ state }: Pick<ReviewPullRequestState, "state">): string | null {
  if (state === "open") return null;
  return state === "unknown" ? "A review can start once GitHub was read." : `This pull request is ${state}, so it is not reviewed. Its notes and earlier reviews stay readable.`;
}
