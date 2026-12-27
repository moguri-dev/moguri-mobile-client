import { randomUUID } from "node:crypto";
import { ownedByPullRequest, reviewOutdated, type Command, type GithubItem, type ReviewDiffResponse, type ReviewNote, type ReviewPreview, type ReviewPullRequestDiffResponse, type ReviewPullRequestQuery, type ReviewPullRequestState, type ReviewResponse, type ReviewRun, type Session } from "@moguri-dev/sdk";
import { GatewayError } from "./errors.ts";
import { REPOSITORY, WORKING_DIFF } from "./panes.ts";

type ReviewCommand = Extract<Command, { type: `review.${string}` }>;
type SessionQuery = { type: "review.notes"; sessionId: string } | { type: "session.review_diff"; sessionId: string; paths?: string[] } | { type: "review.run.preview"; sessionId: string; target: "local" | "pull-request"; paths?: string[] };
type ReviewQuery = SessionQuery | ReviewPullRequestQuery;
/** A chat, or a pull request of a project with no chat (protocol 146). */
type Owner = { sessionId: string } | { projectId: string; pullRequest: number };

const BASE = "b".repeat(40), DIFF_PATH = "src/widgets/demo-widget.ts", LOGO_PATH = "docs/logo.png", LOGO_DIFF = `diff --git a/${LOGO_PATH} b/${LOGO_PATH}\nGitHub shows no text diff for this file.\n`;
/** The digest of what a review would send. It changes when `changeInput` says the session's change did. */
const digest = (round: number) => round.toString(16).padStart(64, "e");
export const FIXTURE_REVIEW_MODEL = "fixture-model";

/** What the reviews need from the rest of the generated computer. */
interface Host {
  sessionById(id: string): Session; sessions(): Session[];
  queue(sessionId: string, text: string, delivery: "queue" | "steer"): string;
  /** A pull request of the generated repository, or undefined when it has none of that number. */
  pull(number: number): GithubItem | undefined;
}

/**
 * Review notes and the review agent of the generated computer (protocol 142), of a chat or of a pull request without one (protocol 146). No model is called: a run stays running until `finish`
 * ends it with one generated finding.
 */
export function fakeReviews({ sessionById, sessions, queue, pull }: Host) {
  let notes: ReviewNote[] = [], runs: ReviewRun[] = [], model: string | null = FIXTURE_REVIEW_MODEL, round = 1, oversize = false, offline: string | null = null;
  const target = { kind: "local" as const, base: BASE, head: null };
  const now = () => new Date().toISOString();
  const owns = (owner: Owner) => (value: ReviewNote | ReviewRun) => "sessionId" in owner ? value.sessionId === owner.sessionId : ownedByPullRequest(value, owner.projectId, owner.pullRequest);
  const noteOf = (owner: Owner, noteId: string) => {
    const note = notes.find((entry) => entry.id === noteId && owns(owner)(entry));
    if (!note) throw new GatewayError(404, "review_note_missing", "That review note is no longer there. Nothing was changed.");
    return note;
  };
  const change = (noteId: string, patch: Partial<ReviewNote>) => { notes = notes.map((entry) => entry.id === noteId ? { ...entry, ...patch, updatedAt: now() } : entry); };
  const diff = (query: Extract<SessionQuery, { type: "session.review_diff" }>): ReviewDiffResponse => {
    sessionById(query.sessionId);
    const unknown = (query.paths ?? []).filter((path) => path !== DIFF_PATH);
    if (unknown.length) throw new GatewayError(409, "review_diff_path", `Not part of this change: ${unknown.join(", ")}. Nothing was substituted.`);
    const included = !oversize || Boolean(query.paths?.length);
    return { type: "session.review_diff", target, baseRef: "main", totalBytes: WORKING_DIFF.length, overLimit: !included, diff: included ? WORKING_DIFF : "",
      files: [{ path: DIFF_PATH, status: "modified", bytes: WORKING_DIFF.length, binary: false, untracked: false, included }] };
  };
  const preview = (query: Extract<SessionQuery, { type: "review.run.preview" }>): ReviewPreview => {
    const session = sessionById(query.sessionId);
    if (query.target === "pull-request" && !session.prUrl) throw new GatewayError(409, "review_pr", "This session has no linked pull request. Nothing was read.");
    if (oversize && !query.paths?.length) throw new GatewayError(409, "review_diff_limit", "This change is larger than 512 KiB of diff. Pick the files to review; nothing was cut silently.");
    return { type: "review.run.preview", target: query.target === "local" ? target : { kind: "pull-request", repository: "sample-owner/sample-project", number: 12, headSha: "a".repeat(40) },
      modelId: model, inputDigest: digest(round), inputBytes: { diff: WORKING_DIFF.length, files: 2048, workItem: 0, rules: 512, total: WORKING_DIFF.length + 2560 },
      truncation: { omittedFiles: [], workItemBytes: null, rulesBytes: null }, missing: [...(model ? [] : ["model" as const]), "work-item"], requests: 1, estimatedTokens: 4200, estimatedUsd: 0.0123 };
  };
  const pullOf = (number: number) => {
    const found = pull(number);
    if (offline) throw new GatewayError(502, "github_unreachable", offline);
    if (!found?.headSha) throw new GatewayError(404, "review_pr_missing", `${REPOSITORY} has no pull request #${number}, or your GitHub account cannot see it. Nothing was read.`);
    return { item: found, target: { kind: "pull-request" as const, repository: REPOSITORY, number, headSha: found.headSha } };
  };
  /** Only a chat that is linked to the pull request may receive its notes; branches of worktrees are not generated. */
  const pullState = (number: number): ReviewPullRequestState => {
    const found = offline ? null : pullOf(number).item, linked = sessions().filter((session) => session.prUrl && session.prUrl === pull(number)?.url), sessionIds = linked.filter((session) => session.status !== "archived").map((session) => session.id);
    const fork = found?.headRepository && found.headRepository !== REPOSITORY ? found.headRepository : null;
    const reason = sessionIds.length ? null : linked.length ? "The chat of this pull request is archived. Restore it to send these notes to it; they stay readable here."
      : fork ? `This pull request comes from the fork ${fork} and no chat is linked to it, so there is no chat to send these notes to. They stay readable here.`
        : `No chat owns the branch ${found?.head ?? "of this pull request"} or is linked to it. Start or link one to send these notes; they stay readable here.`;
    return { repository: REPOSITORY, number, state: found ? found.state as "open" | "closed" | "merged" : "unknown", draft: found?.draft ?? false, headSha: found?.headSha ?? null, headRef: found?.head ?? null, baseRef: found?.base ?? null,
      fork, diagnostic: offline, send: { sessionIds, reason } };
  };
  const pullDiff = (number: number, paths: string[] | undefined): ReviewPullRequestDiffResponse => {
    const { target } = pullOf(number), files = [[DIFF_PATH, WORKING_DIFF], [LOGO_PATH, LOGO_DIFF]] as const, unknown = (paths ?? []).filter((path) => !files.some(([name]) => name === path));
    if (unknown.length) throw new GatewayError(409, "review_diff_path", `Not part of this pull request: ${unknown.join(", ")}. Nothing was substituted.`);
    const overLimit = oversize && !paths, included = files.filter(([path]) => !overLimit && (!paths || paths.includes(path)));
    return { type: "review.diff", target, totalBytes: WORKING_DIFF.length + LOGO_DIFF.length, overLimit, diff: included.map(([, diff]) => diff).join(""),
      files: files.map(([path, diff]) => ({ path, status: path === LOGO_PATH ? "added" : "modified", bytes: diff.length, binary: path === LOGO_PATH, untracked: false, included: included.some(([name]) => name === path) })) };
  };
  const pullPreview = (number: number, paths: string[] | undefined): ReviewPreview => {
    const state = pullState(number);
    if (state.state !== "open") throw new GatewayError(409, "review_pr_closed", `Pull request #${number} is ${state.state === "merged" ? "already merged" : "closed"}, so it is not reviewed. Its notes and earlier reviews stay readable; no model was called.`);
    if (pullDiff(number, paths).overLimit) throw new GatewayError(409, "review_diff_limit", "This pull request is larger than 512 KiB of diff. Pick the files to review; nothing was cut silently.");
    return { type: "review.run.preview", target: pullOf(number).target, modelId: model, inputDigest: digest(round), inputBytes: { diff: WORKING_DIFF.length, files: 2048, workItem: 1024, rules: 512, total: WORKING_DIFF.length + 3584 },
      truncation: { omittedFiles: paths ? [DIFF_PATH, LOGO_PATH].filter((path) => !paths.includes(path)) : [], unseenFiles: paths && !paths.includes(LOGO_PATH) ? [] : [LOGO_PATH], workItemBytes: null, rulesBytes: null },
      missing: [...(model ? [] : ["model" as const]), "files"], requests: 1, estimatedTokens: 5200, estimatedUsd: 0.0156, pullRequest: state,
      workItems: [{ kind: "issue", title: "The sample widget has an old name", url: `https://github.com/${REPOSITORY}/issues/7` }], skippedWorkItems: ["other-owner/other-project#3: it belongs to another owner, so it is not read."] };
  };
  const pullRead = (query: ReviewPullRequestQuery): ReviewResponse => {
    if (query.type === "review.diff") return pullDiff(query.pullRequest, query.paths);
    if (query.type === "review.run.preview") return pullPreview(query.pullRequest, query.paths);
    const state = pullState(query.pullRequest), mine = owns(query);
    for (const note of notes.filter(mine)) {
      const moved = reviewOutdated(note, state.headSha);
      if (state.headSha && (note.state === "open" && moved || note.state === "outdated" && !moved)) change(note.id, { state: moved ? "outdated" : "open" });
    }
    return { type: "review.notes", notes: notes.filter(mine), runs: runs.filter(mine), pullRequest: state };
  };
  const start = (owner: Pick<ReviewRun, "sessionId" | "projectId" | "target">, expectedDigest: string, input: Pick<ReviewRun, "inputBytes" | "truncation">) => {
    if (!model) throw new GatewayError(409, "review_model_missing", "Choose the review agent's model first (the review.model setting). Moguri does not pick one for you.");
    if (expectedDigest !== digest(round)) throw new GatewayError(409, "review_input_changed", "The change, its work item or the repository rules changed since the preview. Preview again; no model was called.");
    const run: ReviewRun = { id: randomUUID(), ...owner, status: "running", modelId: model, providerId: "fixture-cloud", inputDigest: digest(round), ...input,
      result: null, findings: 0, dropped: 0, noteIds: [], usage: null, error: null, startedAt: now(), finishedAt: null };
    runs = [...runs, run];
    return { id: run.id };
  };
  return {
    notes: () => notes, runs: () => runs,
    read: (query: ReviewQuery): ReviewResponse => {
      if ("pullRequest" in query) return pullRead(query);
      if (query.type === "session.review_diff") return diff(query);
      if (query.type === "review.run.preview") return preview(query);
      sessionById(query.sessionId);
      return { type: "review.notes", notes: notes.filter(owns(query)), runs: runs.filter(owns(query)) };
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
        case "review.note.resolve": change(noteOf(command, command.noteId).id, { state: command.resolved === false ? "open" : "resolved" }); return {};
        case "review.notes.send": {
          const session = sessionById(command.sessionId), owner = "pullRequest" in command ? { projectId: command.projectId, pullRequest: command.pullRequest } : { sessionId: command.sessionId };
          if ("pullRequest" in owner) {
            const { send } = pullState(owner.pullRequest);
            if (!send.sessionIds.includes(session.id)) throw new GatewayError(409, "review_send_chat", send.reason ?? "This chat neither owns the pull request's branch nor is linked to it. Nothing was sent.");
          }
          if (session.queueRevision !== command.expectedRevision) throw new GatewayError(409, "revision_conflict", "Another client changed this first. Nothing was applied; review and try again.");
          const chosen = command.noteIds.map((noteId) => noteOf(owner, noteId));
          const messageId = queue(command.sessionId, `Review notes:\n${chosen.map((note, index) => `${index + 1}. ${note.path ?? "Whole change"}${note.path ? `:${note.line}` : ""}: ${note.body}`).join("\n")}`, command.delivery);
          for (const note of chosen) change(note.id, { state: "sent", sentMessageId: messageId, ...("pullRequest" in owner ? { sentSessionId: session.id } : {}) });
          return {};
        }
        case "review.run.start": {
          if (!("pullRequest" in command)) {
            sessionById(command.sessionId);
            return start({ sessionId: command.sessionId, target }, command.expectedDigest, { inputBytes: { diff: WORKING_DIFF.length, files: 2048, workItem: 0, rules: 512, total: WORKING_DIFF.length + 2560 }, truncation: { omittedFiles: [], workItemBytes: null, rulesBytes: null } });
          }
          const { projectId, pullRequest } = command, current = pullOf(pullRequest).target;
          if (runs.some((run) => run.status === "running" && owns({ projectId, pullRequest })(run))) throw new GatewayError(409, "review_running", "A review of this pull request is already running. Stop it or wait for it.");
          if (command.expectedHeadSha !== current.headSha) throw new GatewayError(409, "review_head_moved", "The pull request got new commits since the preview. Preview again; no model was called.");
          const { inputBytes, truncation } = pullPreview(pullRequest, command.paths);
          return start({ sessionId: null, projectId, target: current }, command.expectedDigest, { inputBytes, truncation });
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
    /** Ends the running review of a session, or of a pull request, with one generated finding, which becomes a note. */
    finish: (owner: string | Exclude<Owner, { sessionId: string }>) => {
      const run = runs.find((entry) => owns(typeof owner === "string" ? { sessionId: owner } : owner)(entry) && entry.status === "running");
      if (!run) throw new Error("The fixture has no running review for that session or pull request.");
      const at = now(), note: ReviewNote = { id: randomUUID(), sessionId: run.sessionId, ...(run.projectId ? { projectId: run.projectId } : {}), target: run.target, path: DIFF_PATH, side: "new", line: 2, endLine: 2, anchor: { before: [], text: ["  const name = \"demo\";"], after: [] },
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
    /** GitHub cannot be read, with the reason, or can again. */
    githubOffline: (reason: string | null) => { offline = reason; },
    /** The change is over the diff bound until files are picked. */
    oversize: (over: boolean) => { oversize = over; },
  };
}
