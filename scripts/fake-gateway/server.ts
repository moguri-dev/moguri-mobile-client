import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { limitAlternativeFor, limitAlternatives, limitResumeRefusal, MAX_FAVORITE_MODELS, MoguriError, PHONE_UPLOAD_BODY_BYTES, PHONE_UPLOAD_COMMAND_TYPES, PROTOCOL_VERSION, runningSessionNames, runningSessions, sessionChildBindings, sessionSubtree, type Command, type Controls, type HarnessLimit, type ModelInfo, type PhoneHostVersions, type PlatformQuery, type PublicMessage, type RoutingTurn, type Session, type SessionChildrenReview, type SessionInterruption, type Snapshot, type StoredEvent } from "@moguri-dev/sdk";
import { assertPhoneCommand, assertPhoneQuery, PhoneScopeError } from "../../src/gateway/scope.ts";
import { fakeAttachments } from "./attachments.ts";
import { FIXTURE_HOST_VERSIONS, FIXTURE_PROFILE, fixtureSnapshot, REFERENCE_ROOT, session as fixtureSession } from "./fixtures.ts";
import { configuredControls, routingRead, startingControls } from "./options.ts";
import { GatewayError } from "./errors.ts";
import { fixtureAccounts, selectAccount } from "./accounts.ts";
import { fakeExternal } from "./external.ts";
import { fakePanes } from "./panes.ts";
import { fakeReviews } from "./reviews.ts";

/**
 * A fake phone gateway that speaks the contract in docs/gateway-contract.md against generated fixtures.
 * It exists for development and tests only; the real gateway lives in @moguri-dev/sdk and talks to the real service.
 */
export interface FakeGatewayOptions { port?: number; staticDir?: string; pairingCode?: string; pairingTtlMs?: number; terminals?: boolean; notifications?: boolean }
interface Device { id: string; name: string; token: string; profileId: string; revoked: boolean }
export interface CommandRecord { id: string; deviceId: string; command: Command }

/** A generated P-256 public point (65 bytes, base64url). It signs nothing. */
const FIXTURE_PUSH_KEY = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString("base64url");

const GITHUB_FEED = [
  { kind: "pull", projectId: "project-sample", repository: "sample-owner/sample-project", number: 12, title: "Tidy the demo README", url: "https://github.com/sample-owner/sample-project/pull/12", author: "sample-owner", draft: false, severity: null, createdAt: "2026-01-02T09:00:00.000Z", updatedAt: "2026-01-02T09:30:00.000Z" },
  { kind: "vulnerability", projectId: "project-garden", repository: "sample-owner/garden-notes", number: 3, title: "Sample parser reads past its input", url: "https://github.com/sample-owner/garden-notes/security/dependabot/3", author: null, draft: false, severity: "high", createdAt: "2026-01-02T08:00:00.000Z", updatedAt: "2026-01-02T08:00:00.000Z" },
];
const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json", ".json": "application/json" };

export async function startFakeGateway(options: FakeGatewayOptions = {}) {
  let snapshot: Snapshot = fixtureSnapshot();
  let pairing: { code: string; expiresAt: number } | null = { code: options.pairingCode ?? "TEST-CODE", expiresAt: Date.now() + (options.pairingTtlMs ?? 10 * 60_000) };
  const devices = new Map<string, Device>();
  const receipts = new Map<string, unknown>();
  const commands: CommandRecord[] = [];
  const sockets = new Map<WebSocket, Device>();
  // A terminal here is an echo: it shows a prompt, repeats what was typed and answers each line with a fixed, generated reply.
  const terminalOutput = new Map<string, string>();
  let terminalInput = "";
  const subscriptions = new Map<string, unknown>();
  const settings = { terminals: options.terminals ?? true, notifications: options.notifications ?? true };
  const agentCommands = [
    { id: "activity-2", subject: "npm test -- fixtures", status: "completed", output: "fixture suite: 3 passed\n" },
    { id: "activity-1", subject: "wc -l README.md", status: "completed", output: "12 README.md\n" },
  ];
  /** Prompts that started a turn, with the names of what they carried. Queued ones are in the snapshot. */
  const deliveries: { sessionId: string; text: string; attachments: string[] }[] = [];
  let snapshotReads = 0, droppedSnapshots = 0, droppedReplies = 0, pendingReceipts = 0, snapshotGate: Promise<void> = Promise.resolve();
  let asleep: PromiseWithResolvers<void> | null = null, identityDenied = false, protocol = PROTOCOL_VERSION;
  let hostVersions: PhoneHostVersions | null = FIXTURE_HOST_VERSIONS, referenceBundled = true, cleanupFails = false;
  // Only the snapshot a phone reads carries the computer's versions; the service's own snapshot has no such field.
  const current = (): Snapshot => ({ ...snapshot, protocolVersion: protocol, ...(hostVersions ? { hostVersions } : {}) });
  const BODY_BYTES = 1024 * 1024;
  const allowIdentity = () => {
    if (identityDenied) throw new GatewayError(403, "identity_not_allowed", "This Tailscale user may not use Moguri's phone gateway. Add the login in Settings → Integrations → Phone.");
  };

  const send = (response: ServerResponse, status: number, body: unknown) => {
    response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify(body));
  };
  const bodyLimit = (limit: number) => new GatewayError(413, "body_limit", `Request body exceeds ${Math.round(limit / (1024 * 1024))} MiB.`);
  const readJson = async (request: IncomingMessage, limit = BODY_BYTES): Promise<unknown> => {
    let raw = "";
    for await (const chunk of request) { raw += chunk; if (raw.length > limit) throw bodyLimit(limit); }
    try { return raw ? JSON.parse(raw) : null; } catch { throw new GatewayError(400, "invalid_json", "Request body is not JSON."); }
  };
  const authenticate = (token: string | undefined, profileId: string | undefined): Device => {
    const device = [...devices.values()].find((candidate) => candidate.token === token);
    if (!device) throw new GatewayError(401, "device_unknown", "This phone is not paired with Moguri. Pair it again from Settings → Integrations → Phone.");
    if (device.revoked) throw new GatewayError(401, "device_revoked", "This phone was unpaired in Moguri. Pair it again to reconnect.");
    if (profileId !== device.profileId) throw new GatewayError(403, "device_profile", "This phone is paired with a different Moguri profile.");
    return device;
  };
  const bearer = (request: IncomingMessage) => /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1];
  const header = (request: IncomingMessage, name: string) => { const value = request.headers[name]; return Array.isArray(value) ? value[0] : value; };

  const emit = (event_type: string, session: Session | null, payload: Record<string, unknown>) => {
    snapshot = { ...snapshot, seq: snapshot.seq + 1 };
    const event = { seq: snapshot.seq, schema_version: 1, event_type, payload, profile_id: snapshot.profileId, session_id: session?.id ?? null, project_id: session?.projectId ?? null,
      created_at: new Date().toISOString() } as unknown as StoredEvent;
    for (const socket of sockets.keys()) socket.send(JSON.stringify({ type: "event", event }));
  };
  const updateSession = (id: string, change: (session: Session) => Partial<Session>) => {
    const current = snapshot.sessions.find((session) => session.id === id);
    if (!current) throw new GatewayError(404, "session_not_found", "That session no longer exists.");
    const next = { ...current, ...change(current), revision: current.revision + 1 } as Session;
    snapshot = { ...snapshot, sessions: snapshot.sessions.map((session) => session.id === id ? next : session) };
    return next;
  };
  const expect = (actual: number, expected: number) => {
    if (actual !== expected) throw new GatewayError(409, "revision_conflict", "Another client changed this first. Nothing was applied; review and try again.");
  };
  const note = (text: string) => ({ id: randomUUID(), turnId: "phone", role: "notice" as const, text, timestamp: new Date().toISOString() });

  const panes = fakePanes(updateSession);
  const sessionById = (id: string): Session => {
    const found = snapshot.sessions.find((session) => session.id === id);
    if (!found) throw new GatewayError(404, "session_not_found", "That session no longer exists.");
    return found;
  };
  const attachments = fakeAttachments(sessionById);
  /** The snapshot carries the review notes, the review runs and the external sessions, so each change to them is written back. */
  const reviews = fakeReviews({
    sessionById, sessions: () => snapshot.sessions, pull: panes.pull,
    queue: (sessionId, text, delivery) => {
      const id = randomUUID();
      updateSession(sessionId, (session) => ({ queue: [...session.queue, { id, text, attachments: [], delivery }], queueRevision: session.queueRevision + 1 }));
      return id;
    },
  });
  const external = fakeExternal(() => snapshot);
  const publish = (event_type: string, payload: Record<string, unknown>) => {
    snapshot = { ...snapshot, reviewNotes: reviews.notes(), reviewRuns: reviews.runs(), external: external.snapshot() };
    emit(event_type, null, payload);
  };
  const startSession = (title: string, change: Partial<Session>) => {
    const now = new Date().toISOString(), session = fixtureSession(randomUUID(), title, { createdAt: now, updatedAt: now, ...change });
    snapshot = { ...snapshot, sessions: [...snapshot.sessions, session] };
    return session;
  };

  /**
   * The service's checks before a session is archived or deleted: the attached sessions the phone saw are the ones that exist, they get
   * the same action, and work that would stop was confirmed. Returns the sessions the action applies to, the session itself first.
   */
  const lifecycleTargets = (session: Session, action: "archive" | "delete", review: SessionChildrenReview | undefined, confirmRunning: boolean | undefined): Session[] => {
    const tree = sessionSubtree(snapshot.sessions, session.id);
    if (review && review.action !== action) throw new GatewayError(409, "session_children_action", `Choose to ${action} these subsessions or detach them. No session was changed.`);
    if (tree.length > 1 && !review) throw new GatewayError(409, "session_children_review", "This session has attached subsessions. Review whether to cascade this action or detach them before continuing.");
    if (JSON.stringify(review?.expected ?? []) !== JSON.stringify(sessionChildBindings(snapshot.sessions, session.id))) throw new GatewayError(409, "session_children_stale", "The attached session tree changed after review. No session was changed; review it again.");
    const running = confirmRunning ? [] : runningSessions(snapshot.sessions, [], [session.id]);
    if (running.length) throw new GatewayError(409, "session_running", `${runningSessionNames(running)} ${running.length === 1 ? "is" : "are"} still running. ${action === "archive" ? "Archiving" : "Deleting"} stops ${running.length === 1 ? "its" : "their"} current work. Confirm that you want to stop it to continue; nothing was changed.`);
    return tree;
  };

  const apply = async (device: Device, command: Command): Promise<unknown> => {
    const actor = { kind: "user", via: "phone", deviceId: device.id };
    switch (command.type) {
      case "session.create": {
        const projectId = command.projectId ?? null;
        if (projectId && !snapshot.projects.some((project) => project.id === projectId)) throw new GatewayError(404, "project_not_found", "That project no longer exists.");
        // Every choice is checked before the session exists: a refused one creates nothing.
        const { controls, defaults } = startingControls(snapshot, projectId, command.overrides);
        if (command.reference && !referenceBundled) throw new GatewayError(409, "moguri_reference_missing", "This build has no bundled Moguri docs and code, so ask Moguri can't start. Use a packaged app or set MOGURI_REFERENCE_DIR.");
        if (command.reference && controls.env !== "Local") throw new GatewayError(409, "moguri_reference_env", "Ask Moguri reads the Moguri docs and code on this machine, so it needs the Local environment. Choose Local in the chat defaults.");
        const session = startSession("New session", { projectId, titleSource: "factory", controls, defaults, ...(command.reference ? { homeRoot: { root: REFERENCE_ROOT, device: "1", inode: "1" } } : {}) });
        emit("session.created", session, { actor }); return { id: session.id };
      }
      case "one_chat.open": {
        if (!snapshot.settings.values.experiments?.oneChat) throw new GatewayError(409, "one_chat_off", "Turn on the single chat in Settings > Experiments first.");
        if (snapshot.oneChat.sessionId) return { id: snapshot.oneChat.sessionId };
        const session = startSession("Moguri", { projectId: null, controls: { env: "Local", modelId: "kupo", autonomy: "Manual", budget: { kind: "unlimited" } } });
        snapshot = { ...snapshot, oneChat: { ...snapshot.oneChat, sessionId: session.id, tasks: snapshot.oneChat.tasks.map((task) => ({ ...task, feedSessionId: session.id })) } };
        emit("one_chat.opened", session, { actor }); return { id: session.id };
      }
      case "draft.save": {
        const session = updateSession(command.sessionId, (session) => { expect(session.draft.revision, command.expectedRevision); return { draft: { revision: session.draft.revision + 1, text: command.text, attachments: attachments.keep(session, undefined, command.attachments) } }; });
        emit("draft.saved", session, { actor }); return { revision: session.draft.revision };
      }
      case "message.send": {
        const session = updateSession(command.sessionId, (session) => {
          expect(session.draft.revision, command.expectedRevision);
          attachments.assertSendable(session.id);
          const text = session.draft.text, sent = session.draft.attachments, draft = { revision: session.draft.revision + 1, text: "", attachments: [] };
          const busy = session.turnId !== null;
          if (command.delivery === "queue" || command.held || busy && command.delivery === "auto") {
            return { draft, queueRevision: session.queueRevision + 1, queue: [...session.queue, { id: randomUUID(), text, attachments: sent, delivery: "queue" as const, ...(command.held ? { held: true } : {}) }] };
          }
          const message = { id: randomUUID(), turnId: session.turnId ?? randomUUID(), role: "user" as const, text, timestamp: new Date().toISOString(), ...(sent.length ? { attachments: sent } : {}) };
          deliveries.push({ sessionId: session.id, text, attachments: sent.map((attachment) => attachment.path) });
          return { draft, messages: [...session.messages, message], status: "running", turnId: message.turnId };
        });
        emit("message.sent", session, { actor, delivery: command.delivery }); return { revision: session.draft.revision };
      }
      case "queue.add": {
        const id = randomUUID(), session = updateSession(command.sessionId, (session) => {
          expect(session.queueRevision, command.expectedRevision);
          return { queueRevision: session.queueRevision + 1, queue: [...session.queue, { id, text: command.text, attachments: [], delivery: "queue" as const }] };
        });
        emit("queue.enqueued", session, { actor }); return { id };
      }
      case "queue.send-now": {
        const session = updateSession(command.sessionId, (session) => {
          expect(session.queueRevision, command.expectedRevision);
          const item = session.queue.find((entry) => entry.id === command.messageId);
          if (!item) throw new GatewayError(404, "queue_item", "That queued prompt was already sent or removed.");
          return { queue: session.queue.filter((entry) => entry !== item), queueRevision: session.queueRevision + 1,
            messages: [...session.messages, { id: item.id, turnId: session.turnId ?? randomUUID(), role: "user" as const, text: item.text, timestamp: new Date().toISOString(), ...(item.attachments.length ? { attachments: item.attachments } : {}) }] };
        });
        emit("queue.released", session, { actor, messageId: command.messageId }); return {};
      }
      case "queue.edit": {
        const session = updateSession(command.sessionId, (session) => {
          expect(session.queueRevision, command.expectedRevision);
          if (!session.queue.some((item) => item.id === command.messageId)) throw new GatewayError(409, "queue_claimed", "This message has already been claimed or removed.");
          const kept = command.attachments && attachments.keep(session, command.messageId, command.attachments);
          return { queueRevision: session.queueRevision + 1, queue: session.queue.map((item) => item.id === command.messageId ? { ...item, text: command.text, ...(kept ? { attachments: kept } : {}) } : item) };
        });
        emit("queue.edited", session, { actor, messageId: command.messageId }); return {};
      }
      case "queue.remove": {
        const session = updateSession(command.sessionId, (session) => {
          expect(session.queueRevision, command.expectedRevision);
          if (!session.queue.some((item) => item.id === command.messageId)) throw new GatewayError(409, "queue_claimed", "This message has already been claimed or removed.");
          return { queueRevision: session.queueRevision + 1, queue: session.queue.filter((item) => item.id !== command.messageId) };
        });
        emit("queue.removed", session, { actor, messageId: command.messageId }); return {};
      }
      case "queue.reorder": {
        const session = updateSession(command.sessionId, (session) => {
          expect(session.queueRevision, command.expectedRevision);
          const queue = command.messageIds.flatMap((id) => session.queue.find((item) => item.id === id) ?? []);
          if (new Set(queue).size !== session.queue.length || command.messageIds.length !== session.queue.length) throw new GatewayError(409, "queue_conflict", "Reorder must contain every unclaimed message exactly once.");
          return { queue, queueRevision: session.queueRevision + 1 };
        });
        emit("queue.reordered", session, { actor, messageIds: command.messageIds }); return {};
      }
      case "session.configure": {
        const session = updateSession(command.sessionId, (session) => ({ controls: configuredControls(snapshot, session, command.expectedRevision, command.controls) }));
        emit("session.configured", session, { actor }); return {};
      }
      case "session.archive": {
        const session = sessionById(command.sessionId);
        if (command.expectedRevision !== undefined) expect(session.revision, command.expectedRevision);
        const archivedAt = new Date().toISOString();
        for (const target of lifecycleTargets(session, "archive", command.children, command.confirmRunning)) {
          emit("session.archived", updateSession(target.id, (entry) => ({ status: "archived", archivedAt, turnId: null, pendingApproval: null, pendingQuestionId: null,
            queue: entry.queue.map((item) => ({ ...item, held: true })) })), { actor });
        }
        return {};
      }
      case "session.restore": {
        if (sessionById(command.sessionId).status !== "archived") throw new GatewayError(409, "not_archived", "This session is not archived.");
        emit("session.restored", updateSession(command.sessionId, () => ({ status: "idle", archivedAt: null })), { actor }); return {};
      }
      case "session.delete": {
        const session = sessionById(command.sessionId);
        expect(session.revision, command.expectedRevision);
        const gone = new Set(lifecycleTargets(session, "delete", command.children, command.confirmRunning).map((target) => target.id));
        if (cleanupFails) throw new GatewayError(409, "cleanup_failed", 'The project\'s cleanup script "fixture-cleanup" failed (exit code 1), so the session was kept. Fix the script, or remove the session with skipCleanup.\nfixture cleanup: nothing to stop');
        snapshot = { ...snapshot, sessions: snapshot.sessions.filter((entry) => !gone.has(entry.id)), questions: snapshot.questions.filter((entry) => !gone.has(entry.sessionId)),
          attention: snapshot.attention.filter((entry) => !entry.sessionId || !gone.has(entry.sessionId)) };
        emit("session.deleted", null, { actor, sessionId: session.id }); return {};
      }
      case "session.continue": {
        const session = sessionById(command.sessionId);
        if (!session.interruption) throw new GatewayError(409, "not_interrupted", "This chat has no interrupted work to continue.");
        if (session.turnId) throw new GatewayError(409, "session_busy", "This chat is already running again.");
        const { interruption, ...rest } = session, turnId = interruption.turnId ?? randomUUID();
        snapshot = { ...snapshot, sessions: snapshot.sessions.map((entry) => entry.id === session.id ? { ...rest, revision: session.revision + 1, status: "running", turnId,
          messages: [...session.messages, note("Continuing the interrupted work.")] } : entry) };
        emit("session.interruption_recorded", session, { interruption: null, actor: "user" }); return {};
      }
      case "session.interruption.dismiss": {
        if (!sessionById(command.sessionId).interruption) throw new GatewayError(409, "not_interrupted", "This chat has no interrupted work to dismiss.");
        const { interruption: _, ...rest } = sessionById(command.sessionId);
        snapshot = { ...snapshot, sessions: snapshot.sessions.map((entry) => entry.id === rest.id ? { ...rest, revision: rest.revision + 1 } as Session : entry) };
        emit("session.interruption_recorded", sessionById(command.sessionId), { interruption: null, actor }); return {};
      }
      case "session.limit.continue_at_reset": {
        const { interruption } = sessionById(command.sessionId), limit = interruption?.limit;
        if (!interruption || !limit) throw new GatewayError(409, "limit_missing", "This chat is not waiting on a usage limit. Nothing was changed.");
        const refusal = command.automatic ? limitResumeRefusal(limit) : null;
        if (refusal) throw new GatewayError(409, "limit_not_resumable", refusal);
        emit("session.interruption_recorded", updateSession(command.sessionId, () => ({ interruption: { ...interruption, limit: { ...limit, automatic: command.automatic } } })), { actor }); return {};
      }
      case "session.limit.switch": {
        const session = sessionById(command.sessionId), { alternative } = command;
        const picked = (() => {
          try { return limitAlternativeFor(limitAlternatives(snapshot, session), alternative); }
          catch (error) { if (error instanceof MoguriError) throw new GatewayError(error.status, error.code, error.message); throw error; }
        })();
        if (session.turnId) throw new GatewayError(409, "session_busy", "This chat is already running again.");
        if (alternative.kind === "account" && snapshot.harnessAccounts) snapshot = { ...snapshot, harnessAccounts: selectAccount(snapshot.harnessAccounts, session.interruption!.limit!.harness, alternative.accountId) };
        const { interruption, ...rest } = session, label = picked.kind === "account" ? picked.label : picked.name;
        snapshot = { ...snapshot, sessions: snapshot.sessions.map((entry) => entry.id === session.id ? { ...rest, revision: session.revision + 1, status: "running", turnId: interruption?.turnId ?? randomUUID(),
          controls: alternative.kind === "model" ? { ...session.controls, modelId: alternative.modelId, modelOptions: {} } : session.controls,
          messages: [...session.messages, note(`Continuing the interrupted work on ${label}.`)] } as Session : entry) };
        emit("session.interruption_recorded", session, { interruption: null, actor }); return {};
      }
      case "models.favorite.set": {
        const { settings } = snapshot, starred = settings.values.favoriteModels ?? [];
        expect(settings.revision, command.expectedRevision);
        if (command.favorite && !snapshot.provider.models.some((model) => model.id === command.modelId)) throw new GatewayError(409, "model_favorite", "Star a model this profile offers now. An unknown model ID was not saved.");
        if (command.favorite && starred.length >= MAX_FAVORITE_MODELS) throw new GatewayError(409, "model_favorite_limit", `A profile keeps up to ${MAX_FAVORITE_MODELS} starred models. Unstar one first.`);
        const favoriteModels = command.favorite ? [...new Set([...starred, command.modelId])] : starred.filter((id) => id !== command.modelId);
        snapshot = { ...snapshot, settings: { ...settings, revision: settings.revision + 1, values: { ...settings.values, favoriteModels } } };
        emit("settings.updated", null, { actor }); return {};
      }
      case "review.note.add": case "review.note.resolve": case "review.notes.send": case "review.run.start": case "review.run.stop": {
        const result = reviews.apply(command);
        publish(`review.${command.type.includes("run") ? "run" : "note"}_changed`, { actor }); return result;
      }
      case "external.approval.respond": case "external.question.answer": case "external.follow": case "external.note.queue": case "external.note.withdraw": case "external.prompt.send": case "external.stop": {
        const result = external.apply(command);
        publish("external.session_observed", { actor }); return result;
      }
      case "attachment.image.add":
      case "attachment.upload.add":
      case "attachment.paste.add": return attachments.add(command);
      case "attachment.document.cancel": sessionById(command.sessionId); attachments.cancel(command.captureId); return {};
      case "session.stop": {
        const session = updateSession(command.sessionId, (session) => session.turnId ? { status: "stopped", turnId: null, pendingApproval: null } : {});
        emit("turn.stop_requested", session, { actor }); return {};
      }
      case "approval.respond": {
        const session = updateSession(command.sessionId, (session) => {
          if (session.pendingApproval?.id !== command.approvalId) throw new GatewayError(409, "approval_resolved", "That approval was already answered.");
          return { pendingApproval: null, messages: [...session.messages, note(`${command.allow ? "Allowed" : "Denied"} ${session.pendingApproval.call.name} from ${device.name}.`)] };
        });
        snapshot = { ...snapshot, attention: snapshot.attention.map((entry) => entry.sessionId === session.id && entry.reason === "approval" ? { ...entry, active: false } : entry) };
        emit("approval.resolved", session, { actor, allow: command.allow }); return {};
      }
      case "question.answer":
      case "question.answer_batch": {
        const answers = command.type === "question.answer" ? [command] : command.answers;
        for (const answer of answers) {
          const question = snapshot.questions.find((entry) => entry.id === answer.questionId);
          if (!question || question.status !== "open") throw new GatewayError(409, "question_closed", "That question was already answered or cancelled.");
          expect(question.revision, answer.expectedRevision);
        }
        for (const answer of answers) {
          const question = snapshot.questions.find((entry) => entry.id === answer.questionId)!;
          const text = "skip" in answer ? "Skipped" : answer.text;
          snapshot = { ...snapshot, questions: snapshot.questions.map((entry) => entry === question ? { ...entry, status: "answered", revision: entry.revision + 1, answer: { text } as never } : entry),
            attention: snapshot.attention.map((entry) => entry.sessionId === question.sessionId && entry.reason === "question" ? { ...entry, active: false } : entry) };
          const session = updateSession(question.sessionId, (session) => ({ pendingQuestionId: null, status: "running",
            messages: [...session.messages, { id: randomUUID(), turnId: question.turnId, role: "user" as const, text, timestamp: new Date().toISOString() }] }));
          emit("question.answered", session, { actor, questionId: question.id });
        }
        return {};
      }
      case "attention.acknowledge": {
        const ids = new Set(command.attentionIds);
        snapshot = { ...snapshot, attention: snapshot.attention.map((entry) => ids.has(entry.id) ? { ...entry, acknowledged: true } : entry) };
        emit("attention.acknowledged", null, { actor, attentionIds: command.attentionIds }); return {};
      }
      case "terminal.open": {
        const session = snapshot.sessions.find((entry) => entry.id === command.sessionId);
        if (!session) throw new GatewayError(404, "session_not_found", "That session no longer exists.");
        const terminalId = `terminal-${randomUUID().slice(0, 8)}`;
        terminalOutput.set(terminalId, "\u001b[32mfixture\u001b[0m $ ");
        snapshot = { ...snapshot, terminals: [...snapshot.terminals, { id: terminalId, sessionId: session.id, projectId: session.projectId, title: "Terminal", pid: null,
          cols: command.cols, rows: command.rows, status: "running", diagnostic: null }] };
        emit("terminal.changed", session, { actor }); return { terminalId };
      }
      case "terminal.close": {
        if (!snapshot.terminals.some((terminal) => terminal.id === command.terminalId)) throw new GatewayError(404, "terminal_missing", "Terminal is outside this profile.");
        snapshot = { ...snapshot, terminals: snapshot.terminals.map((terminal) => terminal.id === command.terminalId ? { ...terminal, status: "closed" as const } : terminal) };
        emit("terminal.changed", null, { actor }); return {};
      }
      case "session.side": {
        const session = startSession("Side chat", { kind: "side", parentSessionId: command.sessionId, createdParentSessionId: command.sessionId });
        emit("session.created", session, { actor }); return { id: session.id };
      }
      case "session.from-work": {
        const session = startSession(`Work on #${command.github?.number}`, { projectId: command.projectId });
        emit("session.created", session, { actor }); return { id: session.id };
      }
      case "session.organize": {
        const session = updateSession(command.sessionId, (session) => { expect(session.revision, command.expectedRevision); return command.changes as Partial<Session>; });
        emit("session.organized", session, { actor }); return {};
      }
      case "session.pr.associate": {
        const { number } = command.source;
        panes.link(command.sessionId, number); emit("session.organized", null, { actor }); return {};
      }
      case "workflow.start": {
        const session = updateSession(command.sessionId, (session) => ({ queueRevision: session.queueRevision + 1, queue: [...session.queue, { id: randomUUID(), text: command.prompt, attachments: [], delivery: "queue" as const, workflow: { kind: command.kind } }] as Session["queue"] }));
        emit("message.sent", session, { actor }); return {};
      }
      case "github.execute": {
        const id = panes.execute(command);
        snapshot = { ...snapshot, githubOperations: panes.operations() };
        emit("github.operation_recorded", null, { actor }); return { id };
      }
      case "job.cancel": {
        panes.cancel(command.jobId);
        snapshot = { ...snapshot, githubOperations: panes.operations() };
        emit("github.operation_recorded", null, { actor }); return {};
      }
      default: throw new GatewayError(403, "phone_scope", `A paired phone cannot send "${command.type}".`);
    }
  };

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? "/", "http://gateway.invalid");
    if (!url.pathname.startsWith("/phone/")) return serveStatic(url.pathname, response);
    await asleep?.promise;
    try {
      allowIdentity();
      if (request.method === "POST" && url.pathname === "/phone/v1/pair") {
        const body = await readJson(request) as { code?: unknown; deviceName?: unknown; protocolVersion?: unknown } | null;
        if (body?.protocolVersion !== protocol) throw new GatewayError(409, "protocol_mismatch", `This phone app speaks protocol ${String(body?.protocolVersion)}; Moguri speaks ${protocol}. Update the older one.`);
        if (!pairing || Date.now() > pairing.expiresAt) throw new GatewayError(403, "pairing_expired", "This pairing code expired or was already used. Create a new one in Moguri.");
        if (body?.code !== pairing.code) throw new GatewayError(403, "pairing_code", "That pairing code is not valid.");
        pairing = null;
        const device: Device = { id: `device-${randomUUID().slice(0, 8)}`, name: String(body.deviceName ?? "Phone").slice(0, 64), token: randomBytes(32).toString("base64url"), profileId: FIXTURE_PROFILE, revoked: false };
        devices.set(device.id, device);
        return send(response, 200, { deviceId: device.id, token: device.token, profileId: device.profileId, protocolVersion: protocol });
      }
      const device = authenticate(bearer(request), header(request, "x-moguri-profile"));
      if (request.method === "GET" && url.pathname === "/phone/v1/snapshot") {
        snapshotReads++;
        if (droppedSnapshots > 0) { droppedSnapshots--; request.socket.destroy(); return; }
        await snapshotGate;
        return send(response, 200, current());
      }
      if (request.method === "POST" && url.pathname === "/phone/v1/device/revoke") { revoke(device.id); return send(response, 200, { revoked: true }); }
      if (url.pathname.startsWith("/phone/v1/push/")) {
        if (!settings.notifications) throw new GatewayError(403, "phone_notifications_off", "Phone notifications are off. Turn them on in Settings → Integrations → Phone.");
        if (request.method === "GET" && url.pathname === "/phone/v1/push/key") return send(response, 200, { publicKey: FIXTURE_PUSH_KEY, subscribed: subscriptions.has(device.id) });
        if (request.method === "POST" && url.pathname === "/phone/v1/push/subscribe") {
          const body = await readJson(request) as { subscription?: { endpoint?: unknown } } | null;
          if (typeof body?.subscription?.endpoint !== "string") throw new GatewayError(400, "push_subscription", "The push subscription is not valid.");
          subscriptions.set(device.id, body.subscription); return send(response, 200, { subscribed: true });
        }
        if (request.method === "POST" && url.pathname === "/phone/v1/push/unsubscribe") { subscriptions.delete(device.id); return send(response, 200, { subscribed: false }); }
        throw new GatewayError(404, "not_found", "No such gateway route.");
      }
      if (request.method === "POST" && (url.pathname === "/phone/v1/terminal" || url.pathname === "/phone/v1/query")) {
        const body = await readJson(request) as Record<string, unknown> | null;
        const terminalRead = url.pathname === "/phone/v1/terminal" || body?.type === "terminal.read" || body?.type === "activity.list" || body?.type === "activity.read";
        if (url.pathname === "/phone/v1/query") assertPhoneQuery(body as { type: string } & Record<string, unknown>);
        if (body?.type === "attachment.staged") return send(response, 200, attachments.staged(body));
        if (body?.type === "review.notes" || body?.type === "session.review_diff" || body?.type === "review.run.preview" || body?.type === "review.diff") {
          const before = reviews.notes(), result = reviews.read(body as unknown as Parameters<typeof reviews.read>[0]);
          // Reading a pull request's notes may mark those of another commit outdated, which the phone learns like any other change.
          if (reviews.notes() !== before) publish("review.note_changed", {});
          return send(response, 200, result);
        }
        if (typeof body?.type === "string" && body.type.startsWith("external.")) return send(response, 200, external.read(body as unknown as Parameters<typeof external.read>[0]));
        if (body?.type === "routing.options" || body?.type === "routing.modes") return send(response, 200, routingRead(snapshot, body as { type: string; sessionId?: unknown }));
        if (body?.type === "github.feed") return send(response, 200, { type: "github.feed", readAt: new Date().toISOString(), problems: [{ projectId: "project-garden", list: "vulnerabilities", message: "Alerts are turned off for this repository." }], items: GITHUB_FEED.filter((item) => (body.projectIds as string[]).includes(item.projectId)) });
        if (!terminalRead) return send(response, 200, panes.read(body as unknown as PlatformQuery));
        if (!settings.terminals) throw new GatewayError(403, "phone_terminals_off", "Phone terminals are off. Turn them on in Settings → Integrations → Phone.");
        if (url.pathname === "/phone/v1/terminal") {
          const id = String(body?.terminalId), current = terminalOutput.get(id);
          if (current === undefined || !snapshot.terminals.some((terminal) => terminal.id === id && terminal.status === "running")) throw new GatewayError(404, "terminal_missing", "Terminal is outside this profile.");
          if (body?.action === "input" && typeof body.data === "string") {
            terminalInput += body.data;
            const typed = body.data.replace(/\r/g, "\r\n");
            terminalOutput.set(id, current + typed + (body.data.endsWith("\r") ? `ran: ${body.data.trim()}\r\nfixture $ ` : ""));
          }
          return send(response, 200, { accepted: true });
        }
        if (body?.type === "terminal.read") {
          const terminal = snapshot.terminals.find((entry) => entry.id === body.terminalId), data = terminalOutput.get(String(body.terminalId));
          if (!terminal || data === undefined) throw new GatewayError(404, "terminal_missing", "Terminal is outside this profile.");
          const offset = Math.min(Number(body.offset) || 0, data.length);
          return send(response, 200, { type: "terminal.read", terminal, data: data.slice(offset), baseOffset: offset, nextOffset: data.length });
        }
        if ((body?.type === "activity.list" || body?.type === "activity.read") && body.toolName === "run_command") {
          const entry = (command: (typeof agentCommands)[number], sequence: number) => ({ id: command.id, sessionId: body.sessionId, turnId: null, stepId: null, messageId: null, sequence, updatedSequence: sequence,
            source: "tool", actor: "model", toolName: "run_command", env: "Local", kind: "command", label: "Ran a command", subject: command.subject, status: command.status,
            startedAt: null, finishedAt: null, durationMs: null, durationBasis: "observed-lifecycle", outputBytes: command.output.length, outputBasis: "retained-utf8", hasArguments: true, hasOutput: true });
          const listed = body.sessionId === "session-done" ? agentCommands : [];
          if (body.type === "activity.list") return send(response, 200, { type: "activity.list", activity: { sessionId: body.sessionId, entries: listed.map((command, index) => entry(command, listed.length - index)), nextBefore: null, current: [], currentCount: 0, messageOrder: [] } });
          const found = listed.find((command) => command.id === body.activityId);
          if (!found) throw new GatewayError(404, "activity_missing", "That command is not in this session.");
          return send(response, 200, { type: "activity.read", entry: entry(found, 1), part: "output", content: { text: found.output, bytes: found.output.length, offset: 0, nextOffset: null } });
        }
        throw new GatewayError(403, "phone_scope", "A paired phone cannot read that. Use Moguri on your computer.");
      }
      if (request.method === "POST" && url.pathname === "/phone/v1/command-receipt") {
        const body = await readJson(request) as { id?: string } | null;
        const result = body?.id ? receipts.get(body.id) : undefined;
        if (result && pendingReceipts > 0) { pendingReceipts--; return send(response, 200, { status: "pending" }); }
        return send(response, 200, result ? { status: "committed", result } : { status: "unknown" });
      }
      if (request.method === "POST" && url.pathname === "/phone/v1/commands") {
        // Only the two commands that carry a file's bytes may be larger than every other request.
        const length = Number(request.headers["content-length"] ?? 0);
        const envelope = await readJson(request, PHONE_UPLOAD_BODY_BYTES) as { id?: string; profileId?: string; command?: Command } | null;
        if (!envelope?.id || !envelope.command || envelope.profileId !== device.profileId) throw new GatewayError(400, "invalid_command", "Malformed command envelope.");
        if (length > BODY_BYTES && !PHONE_UPLOAD_COMMAND_TYPES.includes(envelope.command.type)) throw bodyLimit(BODY_BYTES);
        const prior = receipts.get(envelope.id);
        if (prior) return send(response, 200, prior);
        assertPhoneCommand(envelope.command as unknown as { type: string } & Record<string, unknown>);
        const result = { id: envelope.id, ...(await apply(device, envelope.command) as object) };
        receipts.set(envelope.id, result);
        commands.push({ id: envelope.id, deviceId: device.id, command: envelope.command });
        if (droppedReplies > 0) { droppedReplies--; request.socket.destroy(); return; }
        return send(response, 200, result);
      }
      throw new GatewayError(404, "not_found", "No such gateway route.");
    } catch (error) {
      if (error instanceof GatewayError) return send(response, error.status, { error: { code: error.code, message: error.message } });
      if (error instanceof PhoneScopeError) return send(response, 403, { error: { code: error.code, message: error.message } });
      console.error("Fake gateway request failed.", error);
      return send(response, 500, { error: { code: "internal", message: "The fake gateway failed." } });
    }
  };

  const serveStatic = async (path: string, response: ServerResponse) => {
    if (!options.staticDir) { response.writeHead(404).end(); return; }
    const file = normalize(join(options.staticDir, path === "/" ? "index.html" : path));
    if (!file.startsWith(normalize(options.staticDir))) { response.writeHead(403).end(); return; }
    try {
      const body = await readFile(file);
      response.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" }).end(body);
    } catch {
      const index = await readFile(join(options.staticDir, "index.html"));
      response.writeHead(200, { "Content-Type": "text/html" }).end(index);
    }
  };

  const server = createServer((request, response) => void handle(request, response));
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => void (async () => {
    if (new URL(request.url ?? "/", "http://gateway.invalid").pathname !== "/phone/v1/events") { socket.destroy(); return; }
    await asleep?.promise;
    wss.handleUpgrade(request, socket, head, (accepted) => wss.emit("connection", accepted, request));
  })());
  wss.on("connection", (socket) => {
    const timeout = setTimeout(() => socket.close(1008, "authentication timeout"), 5000);
    socket.once("message", (raw) => {
      clearTimeout(timeout);
      try {
        const frame = JSON.parse(String(raw)) as { type?: string; token?: string; profileId?: string; protocolVersion?: number };
        if (frame.type !== "authenticate" || frame.protocolVersion !== protocol) throw new GatewayError(400, "protocol", "Protocol mismatch.");
        allowIdentity();
        const device = authenticate(frame.token, frame.profileId);
        sockets.set(socket, device);
        socket.on("close", () => sockets.delete(socket));
        socket.send(JSON.stringify({ type: "ready", snapshot: current() }));
      } catch {
        socket.close(1008, "authentication failed");
      }
    });
  });

  const revoke = (deviceId: string) => {
    const device = devices.get(deviceId);
    if (!device) return;
    device.revoked = true;
    for (const [socket, owner] of sockets) if (owner.id === deviceId) socket.close(1008, "device revoked");
  };

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    commands,
    devices: () => [...devices.values()].map(({ token: _token, ...device }) => device),
    snapshot: () => snapshot,
    newPairingCode: (code: string, ttlMs = 10 * 60_000) => { pairing = { code, expiresAt: Date.now() + ttlMs }; },
    /** Everything typed into terminals so far. */
    terminalInput: () => terminalInput,
    /** Every Git or GitHub change that was confirmed on the phone, in order. */
    githubActions: () => panes.actions.map((action) => action.kind),
    revoke,
    liveSockets: () => sockets.size,
    pushSubscriptions: () => [...subscriptions.keys()],
    snapshotReads: () => snapshotReads,
    /** Holds every snapshot reply, like a large profile on a slow link, until the returned function is called. */
    holdSnapshots: () => { const gate = Promise.withResolvers<void>(); snapshotGate = gate.promise; return gate.resolve; },
    /** Cuts the connection on the next snapshot reads. */
    dropSnapshots: (count: number) => { droppedSnapshots = count; },
    /** Applies the next command but loses its reply; its receipt then reads "pending" the given number of times. */
    dropNextReply: (pending = 0) => { droppedReplies = 1; pendingReceipts = pending; },
    /** Starts the first queued prompt, like the service does when a turn ends. */
    claimQueued: (sessionId: string) => emit("queue.claimed", updateSession(sessionId, (session) => ({ queue: session.queue.slice(1), queueRevision: session.queueRevision + 1 })), {}),
    /** Adds messages to a session, like prompts sent from the computer and the replies to them, and tells the phone. */
    addMessages: (sessionId: string, messages: PublicMessage[]) => emit("message.sent", updateSession(sessionId, (session) => ({ messages: [...session.messages, ...messages] })), {}),
    /** Streams unrelated events, like a running session does. */
    streamEvents: (count: number) => { for (let index = 0; index < count; index++) emit("tool.output", snapshot.sessions[0] ?? null, { text: "." }); },
    /**
     * Stops answering, like a computer that went to sleep: gateway requests and new event streams hang, and open streams are cut without a
     * goodbye, until the returned function is called. The app itself is still served, as the phone's service worker would.
     */
    sleep: () => {
      const gate = asleep ?? Promise.withResolvers<void>();
      asleep = gate;
      for (const socket of sockets.keys()) socket.terminate();
      return () => { if (asleep === gate) asleep = null; gate.resolve(); };
    },
    /** Refuses every request, as the real gateway does for a Tailscale login that is not on its allowlist. */
    denyIdentity: (denied: boolean) => { identityDenied = denied; if (denied) for (const socket of sockets.keys()) socket.close(1008, "identity not allowed"); },
    deliveries,
    /** Turns one chat mode on or off, as the switch on the computer does. Two sessions are its tasks: one asks something, one is done. */
    setOneChat: (on: boolean) => {
      const { settings } = snapshot, at = "2026-01-02T09:00:00.000Z";
      snapshot = { ...snapshot, settings: { ...settings, revision: settings.revision + 1, values: { ...settings.values, experiments: { oneChat: on } } },
        oneChat: { ...snapshot.oneChat, tasks: ["session-question", "session-done"].map((sessionId) => ({ sessionId, projectId: "project-sample", feedSessionId: snapshot.oneChat.sessionId ?? "", itemIds: [`item-${sessionId}`], createdAt: at, routedAt: at })) } };
      emit("settings.updated", null, {});
    },
    /** Ends the one chat's turn by handing its last message to a new task in garden-notes. */
    routeOneChat: (title: string) => {
      const feed = updateSession(snapshot.oneChat.sessionId!, () => ({ status: "completed", turnId: null })), at = new Date().toISOString();
      const task = startSession(title, { projectId: "project-garden", status: "running", turnId: "turn-routed" });
      snapshot = { ...snapshot, oneChat: { ...snapshot.oneChat, tasks: [...snapshot.oneChat.tasks, { sessionId: task.id, projectId: "project-garden", feedSessionId: feed.id, itemIds: ["item-routed"], createdAt: at, routedAt: at }] } };
      emit("one_chat.routed", feed, {});
      return task.id;
    },
    /** Keeps every later document pending, like a large file being parsed, until the returned function is called. */
    holdDocuments: attachments.holdDocuments,
    /** Documents that are still being parsed. */
    parsingDocuments: attachments.parsing,
    /** Changes a session on the computer, optionally its options, without telling the phone, so the phone's next change is at an old revision. */
    touchSession: (sessionId: string, controls: Partial<Controls> = {}) => { updateSession(sessionId, (session) => ({ controls: { ...session.controls, ...controls } })); },
    /** Takes a model away, like a provider that was disabled, without telling the phone. */
    withdrawModel: (modelId: string) => { snapshot = { ...snapshot, provider: { ...snapshot.provider, models: snapshot.provider.models.filter((model) => model.id !== modelId) } }; },
    /** Saves Kupo's decision model on the computer, or null for Kupo's own choice, and tells the phone. */
    chooseDecisionModel: (decisionModelId: string | null) => {
      const { settings } = snapshot;
      snapshot = { ...snapshot, settings: { ...settings, revision: settings.revision + 1, values: { ...settings.values, kupo: { ...settings.values.kupo, decisionModelId } as typeof settings.values.kupo } } };
      emit("settings.updated", null, {});
    },
    /** Records which model decided how Kupo routed a turn. */
    recordDecision: (sessionId: string, turnId: string, decision: NonNullable<RoutingTurn["decision"]>) => {
      snapshot = { ...snapshot, routings: [...snapshot.routings, { id: `routing-${turnId}`, sessionId, turnId, status: "completed", decision } as RoutingTurn] };
      emit("routing.completed", sessionById(sessionId), {});
    },
    /** Stops a session's work the way a quit of Moguri does, and tells the phone. */
    interrupt: (sessionId: string, cause: SessionInterruption["cause"] = "shutdown") => {
      emit("session.interruption_recorded", updateSession(sessionId, (session) => ({ status: "stopped", turnId: null, pendingApproval: null,
        interruption: { cause, turnId: session.turnId, queuedItemIds: [], at: new Date().toISOString() } })), { actor: "service" });
    },
    /** Stops a session at its harness's usage limit, and tells the phone. A null `resumeAt` is a limit that cannot continue by itself. */
    limitStop: (sessionId: string, limit: Partial<HarnessLimit> = {}) => {
      const resetsAt = new Date(Date.now() + 2 * 3_600_000).toISOString();
      emit("session.interruption_recorded", updateSession(sessionId, (session) => ({ status: "stopped", turnId: null, pendingApproval: null,
        interruption: { cause: "limit", turnId: session.turnId, queuedItemIds: [], at: new Date().toISOString(), limit: { harness: "claude-agent", resetsAt, resumeAt: resetsAt, ...limit } as HarnessLimit } })), { actor: "service" });
    },
    /** Sets whether chats continue by themselves when a limit resets, as the setting on the computer does, and tells the phone. */
    continueAfterLimit: (on: boolean) => {
      const { settings } = snapshot;
      snapshot = { ...snapshot, settings: { ...settings, revision: settings.revision + 1, values: { ...settings.values, interactions: { ...settings.values.interactions, continueAfterLimit: on } as typeof settings.values.interactions } } };
      emit("settings.updated", null, {});
    },
    /** Offers one more model, like a provider or an agent harness that was turned on, and tells the phone. */
    /** Lists the generated harness accounts with their usage (protocol 144). */
    observeAccounts: () => { snapshot = { ...snapshot, ...fixtureAccounts() }; emit("harness.accounts_changed", null, {}); },
    offerModel: (model: ModelInfo) => { snapshot = { ...snapshot, provider: { ...snapshot.provider, models: [...snapshot.provider.models, model] } }; emit("provider.updated", null, {}); },
    /** Changes the settings on the computer without telling the phone, so the phone's next settings change is at an old revision. */
    touchSettings: () => { snapshot = { ...snapshot, settings: { ...snapshot.settings, revision: snapshot.settings.revision + 1 } }; },
    /** The review agent of the generated computer: `finish`, `chooseModel`, `changeInput`, `githubOffline` and `oversize`. Each tells the phone. */
    reviews: {
      finish: (owner: Parameters<typeof reviews.finish>[0]) => { reviews.finish(owner); publish("review.run_finished", {}); },
      chooseModel: (modelId: string | null) => reviews.chooseModel(modelId),
      changeInput: () => reviews.changeInput(),
      githubOffline: (reason: string | null) => reviews.githubOffline(reason),
      oversize: (over: boolean) => reviews.oversize(over),
    },
    /** Adds or changes a pull request of the generated repository, as someone else does on GitHub. */
    setPull: panes.setPull,
    /** Claude Code sessions started outside Moguri: `observe` lists two of them with the setting on and the hook installed. Each tells the phone. */
    external: {
      observe: () => {
        const { settings } = snapshot;
        snapshot = { ...snapshot, settings: { ...settings, revision: settings.revision + 1, values: { ...settings.values, externalSessions: { enabled: true } } } };
        external.observe(); publish("external.session_observed", {});
      },
      ask: () => { external.ask(); publish("external.session_observed", {}); },
      expire: (requestId: string) => { external.expire(requestId); publish("external.approval_expired", {}); },
      idle: (id: string) => { external.idle(id); publish("external.session_observed", {}); },
      removeHook: () => { external.removeHook(); publish("external.hooks_recorded", {}); },
      listen: (on: boolean) => external.listen(on),
    },
    /** Makes the project's cleanup script fail, so a deletion is refused and the session is kept. */
    failCleanup: (fails: boolean) => { cleanupFails = fails; },
    /** A service that runs outside the desktop app has no bundled docs, so Ask Moguri cannot start. */
    withoutReference: () => { referenceBundled = false; },
    /** What the gateway says the computer runs, or null for a gateway that says nothing. */
    reportVersions: (versions: PhoneHostVersions | null) => { hostVersions = versions; },
    /** Speaks another protocol version, like Moguri after an update that the phone app has not caught up with. */
    speakProtocol: (version: number) => { protocol = version; for (const socket of sockets.keys()) socket.close(1008, "protocol mismatch"); },
    close: () => new Promise<void>((resolve, reject) => {
      asleep?.resolve();
      for (const socket of sockets.keys()) socket.terminate();
      // Also the ones that have not authenticated yet, or the server waits for them.
      for (const socket of wss.clients) socket.terminate();
      wss.close();
      server.closeAllConnections();
      server.close((error) => error ? reject(error) : resolve());
    }),
  };
}
export type FakeGateway = Awaited<ReturnType<typeof startFakeGateway>>;
