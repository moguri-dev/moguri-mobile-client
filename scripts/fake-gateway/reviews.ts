import { randomUUID } from "node:crypto";
import type { Command, ReviewDiffResponse, ReviewNote, ReviewPreview, ReviewResponse, ReviewRun, Session } from "@moguri-dev/sdk";
import { GatewayError } from "./errors.ts";
import { WORKING_DIFF } from "./panes.ts";

type ReviewCommand = Extract<Command, { type: `review.${string}` }>;
type ReviewQuery = { type: "review.notes"; sessionId: string } | { type: "session.review_diff"; sessionId: string; paths?: string[] } | { type: "review.run.preview"; sessionId: string; target: "local" | "pull-request"; paths?: string[] };

const BASE = "b".repeat(40), DIFF_PATH = "src/widgets/demo-widget.ts";
/** The digest of what a review would send. It changes when `changeInput` says the session's change did. */
const digest = (round: number) => round.toString(16).padStart(64, "e");
export const FIXTURE_REVIEW_MODEL = "fixture-model";

/**
 * Review notes and the review agent of the generated computer (protocol 142). No model is called: a run stays running until `finish`
 * ends it with one generated finding.
 */
export function fakeReviews(sessionById: (id: string) => Session, queue: (sessionId: string, text: string, delivery: "queue" | "steer") => string) {
  let notes: ReviewNote[] = [], runs: ReviewRun[] = [], model: string | null = FIXTURE_REVIEW_MODEL, round = 1, oversize = false;
  const target = { kind: "local" as const, base: BASE, head: null };
  const now = () => new Date().toISOString();
  const noteOf = (sessionId: string, noteId: string) => {
    const note = notes.find((entry) => entry.id === noteId && entry.sessionId === sessionId);
    if (!note) throw new GatewayError(404, "review_note_missing", "That review note is no longer there. Nothing was changed.");
    return note;
  };
  const change = (noteId: string, patch: Partial<ReviewNote>) => { notes = notes.map((entry) => entry.id === noteId ? { ...entry, ...patch, updatedAt: now() } : entry); };
  const diff = (query: Extract<ReviewQuery, { type: "session.review_diff" }>): ReviewDiffResponse => {
    sessionById(query.sessionId);
    const unknown = (query.paths ?? []).filter((path) => path !== DIFF_PATH);
    if (unknown.length) throw new GatewayError(409, "review_diff_path", `Not part of this change: ${unknown.join(", ")}. Nothing was substituted.`);
    const included = !oversize || Boolean(query.paths?.length);
    return { type: "session.review_diff", target, baseRef: "main", totalBytes: WORKING_DIFF.length, overLimit: !included, diff: included ? WORKING_DIFF : "",
      files: [{ path: DIFF_PATH, status: "modified", bytes: WORKING_DIFF.length, binary: false, untracked: false, included }] };
  };
  const preview = (query: Extract<ReviewQuery, { type: "review.run.preview" }>): ReviewPreview => {
    const session = sessionById(query.sessionId);
    if (query.target === "pull-request" && !session.prUrl) throw new GatewayError(409, "review_pr", "This session has no linked pull request. Nothing was read.");
    if (oversize && !query.paths?.length) throw new GatewayError(409, "review_diff_limit", "This change is larger than 512 KiB of diff. Pick the files to review; nothing was cut silently.");
    return { type: "review.run.preview", target: query.target === "local" ? target : { kind: "pull-request", repository: "sample-owner/sample-project", number: 12, headSha: "a".repeat(40) },
      modelId: model, inputDigest: digest(round), inputBytes: { diff: WORKING_DIFF.length, files: 2048, workItem: 0, rules: 512, total: WORKING_DIFF.length + 2560 },
      truncation: { omittedFiles: [], workItemBytes: null, rulesBytes: null }, missing: [...(model ? [] : ["model" as const]), "work-item"], requests: 1, estimatedTokens: 4200, estimatedUsd: 0.0123 };
  };
  return {
    notes: () => notes, runs: () => runs,
    read: (query: ReviewQuery): ReviewResponse => {
      if (query.type === "session.review_diff") return diff(query);
      if (query.type === "review.run.preview") return preview(query);
      sessionById(query.sessionId);
      return { type: "review.notes", notes: notes.filter((note) => note.sessionId === query.sessionId), runs: runs.filter((run) => run.sessionId === query.sessionId) };
    },
    apply: (command: ReviewCommand): { id?: string } => {
      switch (command.type) {
        case "review.note.add": {
          sessionById(command.sessionId);
          const at = now(), note: ReviewNote = { id: randomUUID(), sessionId: command.sessionId, target: command.target, path: command.path, side: command.side, line: command.line, endLine: command.endLine,
            anchor: command.anchor ?? { before: [], text: [], after: [] }, body: command.body, author: { kind: "user" }, requirement: command.requirement ?? null, severity: command.severity ?? null,
            state: "open", sentMessageId: null, githubCommentId: null, createdAt: at, updatedAt: at };
          notes = [...notes, note];
          return { id: note.id };
        }
        case "review.note.resolve": change(noteOf(command.sessionId, command.noteId).id, { state: command.resolved === false ? "open" : "resolved" }); return {};
        case "review.notes.send": {
          const session = sessionById(command.sessionId);
          if (session.queueRevision !== command.expectedRevision) throw new GatewayError(409, "revision_conflict", "Another client changed this first. Nothing was applied; review and try again.");
          const chosen = command.noteIds.map((noteId) => noteOf(command.sessionId, noteId));
          const messageId = queue(command.sessionId, `Review notes:\n${chosen.map((note, index) => `${index + 1}. ${note.path ?? "Whole change"}${note.path ? `:${note.line}` : ""}: ${note.body}`).join("\n")}`, command.delivery);
          for (const note of chosen) change(note.id, { state: "sent", sentMessageId: messageId });
          return {};
        }
        case "review.run.start": {
          sessionById(command.sessionId);
          if (!model) throw new GatewayError(409, "review_model_missing", "Choose the review agent's model first (the review.model setting). Moguri does not pick one for you.");
          if (command.expectedDigest !== digest(round)) throw new GatewayError(409, "review_input_changed", "The change, its work item or the repository rules changed since the preview. Preview again; no model was called.");
          const run: ReviewRun = { id: randomUUID(), sessionId: command.sessionId, target, status: "running", modelId: model, providerId: "fixture-cloud", inputDigest: digest(round),
            inputBytes: { diff: WORKING_DIFF.length, files: 2048, workItem: 0, rules: 512, total: WORKING_DIFF.length + 2560 }, truncation: { omittedFiles: [], workItemBytes: null, rulesBytes: null },
            result: null, findings: 0, dropped: 0, noteIds: [], usage: null, error: null, startedAt: now(), finishedAt: null };
          runs = [...runs, run];
          return { id: run.id };
        }
        case "review.run.stop": {
          const run = runs.find((entry) => entry.id === command.runId);
          if (!run || run.status !== "running") throw new GatewayError(409, "review_run_ended", "That review is not running any more. Nothing was stopped.");
          runs = runs.map((entry) => entry === run ? { ...run, status: "stopped", finishedAt: now() } : entry);
          return {};
        }
        default: throw new GatewayError(403, "phone_scope", `A paired phone cannot send "${command.type}".`);
      }
    },
    /** Ends the running review of a session with one generated finding, which becomes a note. */
    finish: (sessionId: string) => {
      const run = runs.find((entry) => entry.sessionId === sessionId && entry.status === "running");
      if (!run) throw new Error("The fixture has no running review for that session.");
      const at = now(), note: ReviewNote = { id: randomUUID(), sessionId, target: run.target, path: DIFF_PATH, side: "new", line: 2, endLine: 2, anchor: { before: [], text: ["  const name = \"demo\";"], after: [] },
        body: "Generated finding: the name is never changed, so return the text directly.", author: { kind: "review-agent", runId: run.id }, requirement: null, severity: "suggestion",
        state: "open", sentMessageId: null, githubCommentId: null, createdAt: at, updatedAt: at };
      notes = [...notes, note];
      runs = runs.map((entry) => entry === run ? { ...run, status: "finished", finishedAt: at, findings: 1, noteIds: [note.id], usage: { inputTokens: 4000, outputTokens: 200, totalTokens: 4200, estimatedUsd: 0.0123, requests: 1 },
        result: { summary: "Generated summary: the change renames the widget and keeps its behaviour.", requirements: [{ text: "Rename the widget", status: "met", evidence: "The export is renamed." }], findings: [] } } : entry);
    },
    /** The `review.model` setting of the computer, or null while none is chosen there. */
    chooseModel: (modelId: string | null) => { model = modelId; },
    /** The session's change is edited on the computer, so a preview read before is stale. */
    changeInput: () => { round++; },
    /** The change is over the diff bound until files are picked. */
    oversize: (over: boolean) => { oversize = over; },
  };
}
