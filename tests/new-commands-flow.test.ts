// @vitest-environment node
import { claudeAgentModelInfo, type ExternalSession, type ReviewNote } from "@moguri-dev/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ACCOUNT_SIGNED_OUT, ACCOUNT_SPARE, ACCOUNT_WORK } from "../scripts/fake-gateway/accounts.ts";
import { EXTERNAL_BACKGROUND, EXTERNAL_REQUEST, EXTERNAL_TERMINAL } from "../scripts/fake-gateway/external.ts";
import type { FakeGateway } from "../scripts/fake-gateway/server.ts";
import type { PhoneClient } from "../src/gateway/client.ts";
import { continueAllAtReset } from "../src/ui/limits.ts";
import { connectedPhone } from "./support.ts";

let gateway: FakeGateway, client: PhoneClient, close: () => Promise<void>;
beforeEach(async () => { ({ gateway, client, close } = await connectedPhone()); });
afterEach(() => close());
const phone = () => client.getState().snapshot!;

describe("limit choices through the gateway", () => {
  it("records the chat's choice, refuses what cannot continue, continues all and dismisses", async () => {
    const limit = (id: string) => gateway.snapshot().sessions.find((entry) => entry.id === id)?.interruption?.limit;
    await expect(client.command({ type: "session.limit.continue_at_reset", sessionId: "session-done", automatic: true })).rejects.toMatchObject({ code: "limit_missing" });
    gateway.continueAfterLimit(false);
    gateway.limitStop("session-done");
    gateway.limitStop("session-running");
    gateway.limitStop("session-approval", { resumeAt: null });
    await client.refreshNow();
    await client.command({ type: "session.limit.continue_at_reset", sessionId: "session-done", automatic: true });
    expect(limit("session-done")?.automatic).toBe(true);
    expect(phone().sessions.find((entry) => entry.id === "session-done")?.interruption?.limit?.automatic).toBe(true);
    await expect(client.command({ type: "session.limit.continue_at_reset", sessionId: "session-approval", automatic: true })).rejects.toMatchObject({ code: "limit_not_resumable" });
    const result = await continueAllAtReset(client, phone());
    expect(result.changed).toEqual(["session-running"]);
    expect(result.skipped.map((entry) => entry.sessionId)).toEqual(["session-approval"]);
    expect(limit("session-running")?.automatic).toBe(true);
    await client.command({ type: "session.interruption.dismiss", sessionId: "session-approval" });
    expect(gateway.snapshot().sessions.find((entry) => entry.id === "session-approval")?.interruption).toBeUndefined();
    await expect(client.command({ type: "session.interruption.dismiss", sessionId: "session-approval" })).rejects.toMatchObject({ code: "not_interrupted" });
  });
});

describe("starred models and Ultracode through the gateway", () => {
  it("stars one provider's offering at the settings revision, and refuses a model the computer does not offer", async () => {
    const revision = phone().settings.revision;
    await client.command({ type: "models.favorite.set", modelId: "fixture-desk-small", favorite: true, expectedRevision: revision });
    expect(phone().settings.values.favoriteModels).toEqual(["fixture-desk-small"]);
    await expect(client.command({ type: "models.favorite.set", modelId: "fixture-small", favorite: true, expectedRevision: revision })).rejects.toMatchObject({ code: "revision_conflict" });
    await expect(client.command({ type: "models.favorite.set", modelId: "generated-missing", favorite: true, expectedRevision: phone().settings.revision })).rejects.toMatchObject({ code: "model_favorite" });
    await client.command({ type: "models.favorite.set", modelId: "fixture-desk-small", favorite: false, expectedRevision: phone().settings.revision });
    expect(gateway.snapshot().settings.values.favoriteModels).toEqual([]);
  });
  it("turns Ultracode on for a Claude Agent chat with the session's other options", async () => {
    gateway.offerModel(claudeAgentModelInfo("sonnet"));
    await client.refreshNow();
    const session = phone().sessions.find((entry) => entry.id === "session-done")!;
    await client.command({ type: "session.configure", sessionId: session.id, expectedRevision: session.revision, controls: { ...session.controls, modelId: "claude-agent.sonnet", modelOptions: {}, ultracode: true } });
    expect(gateway.snapshot().sessions.find((entry) => entry.id === "session-done")?.controls).toMatchObject({ modelId: "claude-agent.sonnet", ultracode: true, autonomy: "Manual" });
  });
});

describe("review notes and the review agent through the gateway", () => {
  const notes = (): ReviewNote[] => phone().reviewNotes ?? [];
  it("adds a note on a line of the change, resolves and reopens it, and sends it as one queued prompt", async () => {
    const diff = await client.query({ type: "session.review_diff", sessionId: "session-done" });
    expect(diff).toMatchObject({ overLimit: false, baseRef: "main", files: [{ path: "src/widgets/demo-widget.ts", included: true }] });
    await client.command({ type: "review.note.add", sessionId: "session-done", target: diff.target, path: "src/widgets/demo-widget.ts", side: "new", line: 2, endLine: 2, body: "Generated note: keep the old name." });
    expect(notes()).toMatchObject([{ state: "open", line: 2, author: { kind: "user" }, body: "Generated note: keep the old name." }]);
    const [note] = notes();
    await client.command({ type: "review.note.resolve", sessionId: "session-done", noteId: note!.id, resolved: true });
    expect(notes()[0]?.state).toBe("resolved");
    await client.command({ type: "review.note.resolve", sessionId: "session-done", noteId: note!.id, resolved: false });
    const session = () => phone().sessions.find((entry) => entry.id === "session-done")!;
    await expect(client.command({ type: "review.notes.send", sessionId: "session-done", noteIds: [note!.id], delivery: "queue", expectedRevision: session().queueRevision + 1 })).rejects.toMatchObject({ code: "revision_conflict" });
    await client.command({ type: "review.notes.send", sessionId: "session-done", noteIds: [note!.id], delivery: "queue", expectedRevision: session().queueRevision });
    expect(notes()[0]).toMatchObject({ state: "sent", sentMessageId: session().queue[0]?.id });
    expect(session().queue[0]?.text).toContain("Generated note: keep the old name.");
    expect((await client.query({ type: "review.notes", sessionId: "session-done" })).notes).toHaveLength(1);
    expect((await client.query({ type: "review.notes", sessionId: "session-running" })).notes).toHaveLength(0);
  });
  it("starts a review only with the confirmed cost of the preview that was shown, and stops it", async () => {
    const preview = await client.query({ type: "review.run.preview", sessionId: "session-done", target: "local" });
    expect(preview).toMatchObject({ modelId: "fixture-model", requests: 1, estimatedUsd: 0.0123, missing: ["work-item"] });
    const start = { type: "review.run.start", sessionId: "session-done", target: "local", expectedDigest: preview.inputDigest } as const;
    await expect(client.command(start as never)).rejects.toMatchObject({ code: "phone_scope" });
    gateway.reviews.changeInput();
    await expect(client.command({ ...start, confirmCost: true })).rejects.toMatchObject({ code: "review_input_changed" });
    expect(gateway.commands).toHaveLength(0);
    const fresh = await client.query({ type: "review.run.preview", sessionId: "session-done", target: "local" });
    const { id } = await client.command({ ...start, expectedDigest: fresh.inputDigest, confirmCost: true });
    expect(phone().reviewRuns).toMatchObject([{ id, status: "running", modelId: "fixture-model" }]);
    await client.command({ type: "review.run.stop", runId: id! });
    expect(phone().reviewRuns?.[0]?.status).toBe("stopped");
    await expect(client.command({ type: "review.run.stop", runId: id! })).rejects.toMatchObject({ code: "review_run_ended" });
  });
  it("turns a finished review's finding into a note, and refuses a review without a model or over the size bound", async () => {
    const preview = await client.query({ type: "review.run.preview", sessionId: "session-done", target: "local" });
    await client.command({ type: "review.run.start", sessionId: "session-done", target: "local", expectedDigest: preview.inputDigest, confirmCost: true });
    gateway.reviews.finish("session-done");
    await client.refreshNow();
    expect(phone().reviewRuns?.[0]).toMatchObject({ status: "finished", findings: 1 });
    expect(phone().reviewNotes).toMatchObject([{ author: { kind: "review-agent" }, severity: "suggestion", state: "open" }]);
    gateway.reviews.chooseModel(null);
    expect((await client.query({ type: "review.run.preview", sessionId: "session-done", target: "local" })).missing).toContain("model");
    await expect(client.command({ type: "review.run.start", sessionId: "session-done", target: "local", expectedDigest: preview.inputDigest, confirmCost: true })).rejects.toMatchObject({ code: "review_model_missing" });
    gateway.reviews.oversize(true);
    expect(await client.query({ type: "session.review_diff", sessionId: "session-done" })).toMatchObject({ overLimit: true, diff: "", files: [{ included: false }] });
    await expect(client.query({ type: "review.run.preview", sessionId: "session-done", target: "local" })).rejects.toMatchObject({ code: "review_diff_limit" });
    expect((await client.query({ type: "session.review_diff", sessionId: "session-done", paths: ["src/widgets/demo-widget.ts"] })).overLimit).toBe(false);
  });
});

describe("the review of a pull request without a chat through the gateway", () => {
  const owner = { projectId: "project-sample", pullRequest: 13 }, HEAD = "a".repeat(40), MOVED = "c".repeat(40);
  const read = async () => (await client.query({ type: "review.notes", ...owner })).pullRequest!;
  const begin = async (paths?: string[]) => {
    const picked = paths ? { paths } : {}, preview = await client.query({ type: "review.run.preview", ...owner, ...picked });
    return client.command({ type: "review.run.start", ...owner, expectedHeadSha: HEAD, expectedDigest: preview.inputDigest, confirmCost: true, ...picked });
  };
  beforeEach(() => gateway.setPull(13, { title: "Generated fork change", draft: true, headRepository: "sample-fork/sample-project" }));

  it("reports state, draft and fork, and why no chat can take the notes", async () => {
    expect(await read()).toMatchObject({ state: "open", draft: true, fork: "sample-fork/sample-project", headSha: HEAD, diagnostic: null, send: { sessionIds: [], reason: expect.stringContaining("no chat is linked to it") } });
    await expect(client.query({ type: "review.notes", projectId: "project-sample", pullRequest: 99 })).rejects.toMatchObject({ code: "review_pr_missing" });
    gateway.reviews.githubOffline("GitHub could not be reached.");
    expect(await read()).toMatchObject({ state: "unknown", headSha: null, diagnostic: "GitHub could not be reached." });
  });
  it("starts one review at the previewed commit, stops it, and keeps its notes apart from the chats' notes", async () => {
    const { id } = await begin();
    expect(phone().reviewRuns).toMatchObject([{ id, sessionId: null, projectId: "project-sample", target: { number: 13, headSha: HEAD }, status: "running" }]);
    await expect(begin()).rejects.toMatchObject({ code: "review_running" });
    await client.command({ type: "review.run.stop", runId: id! });
    expect(phone().reviewRuns?.[0]?.status).toBe("stopped");
    await begin();
    gateway.reviews.finish(owner);
    await client.refreshNow();
    const note = phone().reviewNotes![0]!;
    expect(note).toMatchObject({ sessionId: null, projectId: "project-sample", state: "open", line: 2 });
    expect((await client.query({ type: "review.notes", sessionId: "session-done" })).notes).toEqual([]);
    await client.command({ type: "review.note.resolve", ...owner, noteId: note.id, resolved: true });
    expect(phone().reviewNotes![0]!.state).toBe("resolved");
    await client.command({ type: "review.note.resolve", ...owner, noteId: note.id, resolved: false });
    const send = { type: "review.notes.send" as const, ...owner, sessionId: "session-done", noteIds: [note.id], delivery: "queue" as const, expectedRevision: 0 };
    await expect(client.command(send)).rejects.toMatchObject({ code: "review_send_chat" });
    gateway.setPull(13, { url: "https://github.com/sample-owner/sample-project/pull/12" });
    await client.command(send);
    expect(phone().reviewNotes![0]).toMatchObject({ state: "sent", sentSessionId: "session-done" });
  });
  it("refuses a start after new commits or a merge, and marks the notes of the old commit outdated", async () => {
    await begin();
    gateway.reviews.finish(owner);
    gateway.setPull(13, { headSha: MOVED });
    await expect(begin()).rejects.toMatchObject({ code: "review_head_moved" });
    expect((await client.query({ type: "review.notes", ...owner })).notes[0]!.state).toBe("outdated");
    await client.refreshNow();
    expect(phone().reviewNotes![0]!.state).toBe("outdated");
    gateway.setPull(13, { state: "merged" });
    await expect(client.query({ type: "review.run.preview", ...owner })).rejects.toMatchObject({ code: "review_pr_closed" });
    expect((await client.query({ type: "review.notes", ...owner })).notes).toHaveLength(1);
  });
  it("needs picked files over the size bound, and names what was left out", async () => {
    gateway.reviews.oversize(true);
    expect(await client.query({ type: "review.diff", ...owner })).toMatchObject({ overLimit: true, diff: "" });
    await expect(begin()).rejects.toMatchObject({ code: "review_diff_limit" });
    await begin(["src/widgets/demo-widget.ts"]);
    expect(phone().reviewRuns?.[0]?.truncation.omittedFiles).toEqual(["docs/logo.png"]);
  });
});

describe("external sessions through the gateway", () => {
  const external = (id: string): ExternalSession | undefined => phone().external?.sessions.find((entry) => entry.id === id);
  beforeEach(async () => { gateway.external.observe(); await client.refreshNow(); });

  it("lists the sessions with the waiting request, and reads status, activity and transcript but never the hook preview", async () => {
    expect(phone().external?.sessions.map((entry) => [entry.id, entry.state, entry.background])).toEqual([[EXTERNAL_TERMINAL, "waiting", false], [EXTERNAL_BACKGROUND, "working", true]]);
    expect(phone().external?.approvals).toMatchObject([{ id: EXTERNAL_REQUEST, status: "waiting", tool: "Bash" }]);
    expect((await client.query({ type: "external.status" })).status).toMatchObject({ enabled: true, listener: { state: "listening" } });
    expect((await client.query({ type: "external.activity", id: EXTERNAL_TERMINAL })).activity.map((entry) => entry.kind)).toEqual(["prompt", "tool", "permission"]);
    const { chat } = await client.query({ type: "external.chat", id: EXTERNAL_TERMINAL });
    expect(chat?.turns.map((turn) => turn.id)).toEqual(["turn-2"]);
    expect((await client.query({ type: "external.chat", id: EXTERNAL_TERMINAL, known: chat!.version })).chat).toBeNull();
    expect((await client.query({ type: "external.git", id: EXTERNAL_TERMINAL, diff: true })).branch).toBe("feat/generated");
    await expect(client.query({ type: "external.hooks.preview", action: "install" } as never)).rejects.toMatchObject({ code: "phone_scope" });
  });
  it("answers one request once, and not after it expired", async () => {
    await client.command({ type: "external.approval.respond", requestId: EXTERNAL_REQUEST, allow: true });
    expect(phone().external?.approvals[0]).toMatchObject({ status: "allowed" });
    expect(external(EXTERNAL_TERMINAL)?.state).toBe("working");
    await expect(client.command({ type: "external.approval.respond", requestId: EXTERNAL_REQUEST, allow: false })).rejects.toMatchObject({ code: "external_approval_answered" });
    gateway.external.observe();
    gateway.external.expire(EXTERNAL_REQUEST);
    await expect(client.command({ type: "external.approval.respond", requestId: EXTERNAL_REQUEST, allow: true })).rejects.toMatchObject({ code: "external_approval_expired" });
  });
  it("sends and withdraws a message, prompts and stops only a background session, and takes nothing over", async () => {
    const { id } = await client.command({ type: "external.note.queue", id: EXTERNAL_TERMINAL, text: "Generated note: skip the slow test." });
    expect(external(EXTERNAL_TERMINAL)?.notes).toMatchObject([{ id, text: "Generated note: skip the slow test." }]);
    await client.command({ type: "external.note.withdraw", noteId: id! });
    expect(external(EXTERNAL_TERMINAL)?.notes).toEqual([]);
    await expect(client.command({ type: "external.note.withdraw", noteId: id! })).rejects.toMatchObject({ code: "external_note_missing" });
    await expect(client.command({ type: "external.prompt.send", id: EXTERNAL_TERMINAL, text: "Generated prompt" })).rejects.toMatchObject({ code: "external_unavailable", message: expect.stringContaining("takes a message through Moguri") });
    await expect(client.command({ type: "external.stop", id: EXTERNAL_TERMINAL })).rejects.toMatchObject({ code: "external_unavailable" });
    await client.command({ type: "external.prompt.send", id: EXTERNAL_BACKGROUND, text: "Generated prompt: also weed bed two." });
    expect(phone().external?.actions[0]).toMatchObject({ kind: "prompt", status: "exited", exitCode: 0, externalSessionId: EXTERNAL_BACKGROUND });
    await client.command({ type: "external.stop", id: EXTERNAL_BACKGROUND });
    expect(external(EXTERNAL_BACKGROUND)?.state).toBe("stopped");
    await expect(client.command({ type: "external.adopt", id: EXTERNAL_BACKGROUND } as never)).rejects.toMatchObject({ code: "phone_scope" });
    gateway.external.removeHook();
    await expect(client.command({ type: "external.note.queue", id: EXTERNAL_TERMINAL, text: "Generated note" })).rejects.toMatchObject({ code: "external_unavailable", message: expect.stringContaining("Install it first") });
  });
});

describe("switching at a limit through the gateway", () => {
  it("continues on the offered account, which becomes the selected one, and refuses what is not offered", async () => {
    gateway.offerModel(claudeAgentModelInfo("sonnet"));
    gateway.observeAccounts();
    gateway.limitStop("session-done");
    gateway.limitStop("session-running");
    await client.refreshNow();
    const active = () => gateway.snapshot().harnessAccounts?.harnesses[0]?.activeAccountId;
    await expect(client.command({ type: "session.limit.switch", sessionId: "session-done", alternative: { kind: "account", accountId: ACCOUNT_SPARE } })).rejects.toMatchObject({ code: "limit_alternative_refused", message: expect.stringContaining("reached its own limit") });
    await expect(client.command({ type: "session.limit.switch", sessionId: "session-done", alternative: { kind: "account", accountId: ACCOUNT_SIGNED_OUT } })).rejects.toMatchObject({ code: "limit_alternative_refused" });
    await expect(client.command({ type: "session.limit.switch", sessionId: "session-done", alternative: { kind: "account", accountId: "generated-missing" } })).rejects.toMatchObject({ code: "limit_alternative_missing" });
    await expect(client.command({ type: "session.limit.switch", sessionId: "session-question", alternative: { kind: "account", accountId: ACCOUNT_WORK } })).rejects.toMatchObject({ code: "limit_missing" });
    await expect(client.command({ type: "harness.account.select", harness: "claude-agent", accountId: ACCOUNT_WORK, expectedRevision: 3 } as never)).rejects.toMatchObject({ code: "phone_scope" });
    expect(active()).toBe("default");
    await client.command({ type: "session.limit.switch", sessionId: "session-done", alternative: { kind: "account", accountId: ACCOUNT_WORK } });
    expect(active()).toBe(ACCOUNT_WORK);
    expect(gateway.snapshot().sessions.find((entry) => entry.id === "session-done")).toMatchObject({ status: "running" });
    expect(gateway.snapshot().sessions.find((entry) => entry.id === "session-done")?.interruption).toBeUndefined();
    await client.command({ type: "session.limit.switch", sessionId: "session-running", alternative: { kind: "model", modelId: "fixture-small" } });
    expect(gateway.snapshot().sessions.find((entry) => entry.id === "session-running")?.controls.modelId).toBe("fixture-small");
    expect(active()).toBe(ACCOUNT_WORK);
  });
});
