import { randomUUID } from "node:crypto";
import { emptyExternalSnapshot, EXTERNAL_LIMITS, externalAnswerProblem, externalActionContext, externalSessionActions, type Command, type ExternalAction, type ExternalActivity, type ExternalApproval, type ExternalChat, type ExternalChatTurn, type ExternalSession,
  type ExternalSessionResponse, type ExternalSnapshot, type ExternalStatus, type Snapshot } from "@moguri-dev/sdk";
import { GatewayError } from "./errors.ts";

type ExternalCommand = Extract<Command, { type: `external.${string}` }>;
type ExternalQuery = { type: "external.status" } | { type: "external.activity"; id: string; limit?: number } | { type: "external.chat"; id: string; before?: number; known?: string } |
  { type: "external.git"; id: string } | { type: "external.files"; id: string; path: string } | { type: "external.file"; id: string; path: string };

const at = (minutes: number) => new Date(Date.UTC(2026, 0, 2, 10, minutes)).toISOString();
const external = (id: string, change: Partial<ExternalSession>): ExternalSession => ({
  id, agent: "claude-code", nativeId: `native-${id}`, shortId: null, cwd: "/Users/sample/workspace/sample-project", name: null, state: "idle", waitingFor: null, background: false,
  source: { listed: true, hooked: true }, projectId: "project-sample", startedAt: at(0), firstSeenAt: at(0), lastSeenAt: at(5), lastActivityAt: at(5), summary: null,
  transcriptPath: "/Users/sample/.claude/projects/sample/transcript.jsonl", notes: [], adoptedSessionId: null, revision: 0, ...change,
});
export const EXTERNAL_TERMINAL = "external-terminal", EXTERNAL_BACKGROUND = "external-background", EXTERNAL_REQUEST = "external-request-1", EXTERNAL_QUESTION = "external-question-1";

const turn = (id: string, minutes: number, text: string, parts: ExternalChatTurn["parts"]): ExternalChatTurn => ({ id, prompt: { text, images: 0, at: at(minutes), automatic: false }, parts, models: ["claude-generated-1"],
  usage: { inputTokens: 260, outputTokens: 10, cacheReadTokens: 200, cacheWriteTokens: 40, calls: 2 }, startedAt: at(minutes), finishedAt: at(minutes + 1) });
/** Claude Code's transcript in two pages: the latest turn, and the one before it. */
const LATEST = turn("turn-2", 3, "Generated prompt: run the widget tests.", [
  { kind: "thought", id: "thought-1", text: "Generated thought.", at: at(3) },
  { kind: "tool", id: "tool-1", name: "Read", activity: "read-file", label: "Read file", subject: "src/widgets/demo-widget.ts", status: "completed", arguments: "{}", result: "export const generated = true;", clipped: false, startedAt: at(3), finishedAt: at(3) },
  { kind: "text", id: "text-2", text: "The widget is **renamed**.\n\n- one\n- two", at: at(4) }]);
const FIRST = turn("turn-1", 1, "Generated prompt: tidy the sample widget.", [{ kind: "text", id: "text-1", text: "Generated reply: I will rename the widget and run the tests.", at: at(2) }]);
const chatPage = (version: string, before?: number): ExternalChat => ({ version, turns: [before ? FIRST : LATEST], nextBefore: before ? null : 1, branch: "feat/generated", contextTokens: 130, pullRequests: [],
  tasks: before ? null : [{ text: "Rename the widget", status: "done" }, { text: "Run the tests", status: "in_progress" }] });
const FILE = "export const generated = true;\n";

/** Claude Code sessions the generated computer watches without owning them (protocols 143 and 148). Nothing here starts or reaches Claude Code. */
export function fakeExternal(snapshot: () => Snapshot) {
  let state: ExternalSnapshot = emptyExternalSnapshot(), listening = true;
  const activity = new Map<string, ExternalActivity[]>();
  const now = () => new Date().toISOString();
  const patch = (id: string, change: (session: ExternalSession) => Partial<ExternalSession>) => {
    state = { ...state, sessions: state.sessions.map((entry) => entry.id === id ? { ...entry, ...change(entry), revision: entry.revision + 1 } : entry) };
  };
  const session = (id: string): ExternalSession => {
    const found = state.sessions.find((entry) => entry.id === id);
    if (!found) throw new GatewayError(404, "external_session_missing", "That external session is no longer listed.");
    return found;
  };
  /** The service refuses with the reasons `externalSessionActions` gives. */
  const available = (target: ExternalSession, action: "respond" | "note" | "prompt" | "stop" | "transcript") => {
    const { available: allowed, reason } = externalSessionActions(target, externalActionContext({ settings: snapshot().settings, external: state }, { status: { listener: { state: listening ? "listening" : "failed", port: 47_843, diagnostic: null } } }))[action];
    if (!allowed) throw new GatewayError(409, "external_unavailable", reason ?? "That is not available for this session.");
  };
  const act = (kind: ExternalAction["kind"], target: ExternalSession, preview: string | null) => {
    const action: ExternalAction = { id: randomUUID(), kind, externalSessionId: target.id, preview, status: "exited", exitCode: 0, copied: false, diagnostic: null, startedAt: now(), endedAt: now() };
    state = { ...state, actions: [action, ...state.actions] };
  };
  const status = (): ExternalStatus => ({ enabled: snapshot().settings.values.externalSessions?.enabled === true, executable: "/usr/local/bin/claude", watch: state.watch, pollMs: 5000,
    listener: { state: listening ? "listening" : "failed", port: 47_843, diagnostic: listening ? null : "The generated listener is down." }, hooks: state.hooks, approvalWaitSeconds: 25,
    dropped: { own: 0, unknownEvent: 0, rateLimited: 0, refused: 0 } });
  return {
    snapshot: () => state,
    read: (query: ExternalQuery): ExternalSessionResponse => {
      if (query.type === "external.status") return { type: query.type, status: status() };
      const target = session(query.id);
      if (query.type === "external.activity") return { type: query.type, activity: (activity.get(target.id) ?? []).slice(-(query.limit ?? EXTERNAL_LIMITS.activity)) };
      if (query.type === "external.git") return { type: query.type, branch: "feat/generated", repository: "sample-org/sample-project", status: " M src/widgets/demo-widget.ts",
        diff: "diff --git a/src/widgets/demo-widget.ts b/src/widgets/demo-widget.ts\n--- a/src/widgets/demo-widget.ts\n+++ b/src/widgets/demo-widget.ts\n@@ -1 +1 @@\n-export const generated = false;\n+export const generated = true;\n" };
      if (query.type === "external.files") return { type: query.type, path: query.path, entries: ["src/", "README.md"] };
      if (query.type === "external.file") return { type: query.type, path: query.path, text: FILE, digest: "4".repeat(64), bytes: FILE.length };
      available(target, "transcript");
      const version = String(target.revision);
      return { type: query.type, chat: query.known === version ? null : chatPage(version, query.before) };
    },
    apply: (command: ExternalCommand): { id?: string } => {
      switch (command.type) {
        case "external.approval.respond": {
          const approval = state.approvals.find((entry) => entry.id === command.requestId);
          if (!approval) throw new GatewayError(404, "external_approval_missing", "That permission request is not known. Nothing was answered.");
          if (approval.status === "expired") throw new GatewayError(409, "external_approval_expired", "That permission request is no longer waiting in Moguri: it was not answered in time. Answer it in the Claude Code terminal.");
          if (approval.status !== "waiting") throw new GatewayError(409, "external_approval_answered", "That permission request was already answered. Nothing was sent again.");
          available(session(approval.externalSessionId), "respond");
          state = { ...state, approvals: state.approvals.map((entry) => entry === approval ? { ...approval, status: command.allow ? "allowed" : "denied", closedAt: now() } : entry) };
          patch(approval.externalSessionId, () => ({ state: "working", waitingFor: null }));
          return {};
        }
        case "external.question.answer": {
          const approval = state.approvals.find((entry) => entry.id === command.requestId);
          if (!approval?.questions || approval.status !== "waiting") throw new GatewayError(409, "external_approval_answered", "That question is no longer waiting. Nothing was sent.");
          const problem = externalAnswerProblem(approval.questions, command.answers);
          if (problem) throw new GatewayError(400, "external_answer_invalid", problem);
          available(session(approval.externalSessionId), "respond");
          state = { ...state, approvals: state.approvals.map((entry) => entry === approval ? { ...approval, status: "allowed", closedAt: now() } : entry) };
          patch(approval.externalSessionId, () => ({ state: "working", waitingFor: null }));
          return {};
        }
        case "external.follow": patch(session(command.id).id, () => ({ follow: command.follow })); return {};
        case "external.note.queue": {
          const target = session(command.id);
          available(target, "note");
          const note = { id: randomUUID(), externalSessionId: target.id, text: command.text, queuedAt: now() };
          patch(target.id, (entry) => ({ notes: [...entry.notes, note] }));
          return { id: note.id };
        }
        case "external.note.withdraw": {
          const owner = state.sessions.find((entry) => entry.notes.some((note) => note.id === command.noteId));
          if (!owner) throw new GatewayError(409, "external_note_missing", "That note is no longer waiting: Claude Code already read it, or it was withdrawn.");
          patch(owner.id, (entry) => ({ notes: entry.notes.filter((note) => note.id !== command.noteId) }));
          return {};
        }
        case "external.prompt.send": {
          const target = session(command.id);
          available(target, "prompt");
          act("prompt", target, command.text.slice(0, EXTERNAL_LIMITS.preview));
          patch(target.id, () => ({ state: "working", summary: command.text.slice(0, EXTERNAL_LIMITS.preview), lastActivityAt: now() }));
          return {};
        }
        case "external.stop": {
          const target = session(command.id);
          available(target, "stop");
          act("stop", target, null);
          patch(target.id, () => ({ state: "stopped" }));
          return {};
        }
        default: throw new GatewayError(403, "phone_scope", `A paired phone cannot send "${command.type}".`);
      }
    },
    /**
     * Two generated sessions appear: one in a terminal that waits for a permission, one in the background that works. The hook counts
     * as installed, so both can be steered.
     */
    observe: () => {
      const waiting: ExternalApproval = { id: EXTERNAL_REQUEST, externalSessionId: EXTERNAL_TERMINAL, tool: "Bash", preview: "npm test -- widgets", requestedAt: now(),
        expiresAt: new Date(Date.now() + 25_000).toISOString(), status: "waiting", expiry: null, closedAt: null };
      state = { sessions: [external(EXTERNAL_TERMINAL, { name: "Generated widget tidy-up", state: "waiting", waitingFor: "permission for Bash", summary: "Bash: npm test -- widgets" }),
        external(EXTERNAL_BACKGROUND, { shortId: "bg-12", background: true, state: "working", cwd: "/Users/sample/workspace/garden-notes", projectId: "project-garden", summary: "Edit: notes/beds.md" })],
        approvals: [waiting], actions: [], watch: { status: "ok", diagnostic: null, at: now() },
        hooks: { installed: true, settingsPath: "/Users/sample/.claude/settings.json", port: 47_843, tokenDigest: "1".repeat(64), blockDigest: "2".repeat(64), fileDigest: "3".repeat(64),
          events: ["SessionStart", "PermissionRequest", "Stop"], at: at(0), revision: 0 } };
      activity.set(EXTERNAL_TERMINAL, [{ id: "activity-1", at: at(3), kind: "prompt", tool: null, preview: "Tidy the sample widget.", outcome: null },
        { id: "activity-2", at: at(4), kind: "tool", tool: "Edit", preview: "src/widgets/demo-widget.ts", outcome: "ok" },
        { id: "activity-3", at: at(5), kind: "permission", tool: "Bash", preview: "npm test -- widgets", outcome: null }]);
      activity.set(EXTERNAL_BACKGROUND, [{ id: "activity-4", at: at(5), kind: "tool", tool: "Edit", preview: "notes/beds.md", outcome: "ok" }]);
    },
    /** The terminal session asks two questions instead of a permission. */
    ask: () => {
      const question: ExternalApproval = { id: EXTERNAL_QUESTION, externalSessionId: EXTERNAL_TERMINAL, tool: "AskUserQuestion", preview: "Which generated colour?", requestedAt: now(),
        expiresAt: new Date(Date.now() + 25_000).toISOString(), status: "waiting", expiry: null, closedAt: null, questions: [
          { question: "Which generated colour?", header: "Look", multiSelect: false, options: [{ label: "Red", description: "Generated warm tone" }, { label: "Blue", description: null }] },
          { question: "Which generated parts?", header: "Scope", multiSelect: true, options: [{ label: "Parser", description: null }, { label: "Docs", description: null }] }] };
      state = { ...state, approvals: [question] };
      patch(EXTERNAL_TERMINAL, () => ({ state: "waiting", waitingFor: "an answer" }));
    },
    /** Claude Code stopped waiting for Moguri, so the terminal prompt took over. */
    expire: (requestId: string) => {
      state = { ...state, approvals: state.approvals.map((entry) => entry.id === requestId && entry.status === "waiting" ? { ...entry, status: "expired", expiry: "timeout", closedAt: now() } : entry) };
    },
    /** Claude Code finished its turn in this session. */
    idle: (id: string) => { patch(id, () => ({ state: "idle", waitingFor: null })); },
    /** The user removed Moguri's hook from Claude Code. */
    removeHook: () => { state = { ...state, hooks: state.hooks && { ...state.hooks, installed: false } }; },
    listen: (on: boolean) => { listening = on; },
  };
}
