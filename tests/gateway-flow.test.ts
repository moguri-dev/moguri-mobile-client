// @vitest-environment node
import { DraftEditor } from "@moguri-dev/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PhoneClient } from "../src/gateway/client.ts";
import type { DeviceCredential } from "../src/gateway/credential.ts";
import { pairDevice } from "../src/gateway/pairing.ts";
import { sendPrompt } from "../src/gateway/send.ts";
import { startFakeGateway, type FakeGateway } from "../scripts/fake-gateway/server.ts";

const waitFor = async (check: () => boolean, label: string, timeout = 5000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

describe("phone client against the fake gateway", () => {
  let gateway: FakeGateway, credential: DeviceCredential, client: PhoneClient;
  beforeEach(async () => {
    gateway = await startFakeGateway({ pairingCode: "ABCD-1234" });
    credential = await pairDevice(gateway.origin, "ABCD-1234", "Test phone");
    client = new PhoneClient(gateway.origin, credential);
    await client.connect();
    await waitFor(() => client.getState().status === "connected", "connection");
  });
  afterEach(async () => { client.disconnect(); await gateway.close(); });
  const session = (id: string) => client.getState().snapshot!.sessions.find((entry) => entry.id === id)!;

  it("sends a prompt through the shared draft editor with device provenance", async () => {
    const editor = new DraftEditor(client, "session-done", session("session-done").draft);
    editor.edit("Add a changelog entry.");
    await editor.send("auto");
    editor.dispose();
    await waitFor(() => session("session-done").messages.some((message) => message.text === "Add a changelog entry."), "sent message");
    expect(gateway.commands.map((entry) => entry.command.type)).toEqual(["draft.save", "message.send"]);
    expect(new Set(gateway.commands.map((entry) => entry.deviceId))).toEqual(new Set([credential.deviceId]));
  });

  it("opens the session's terminal, types into it and reads what it printed", async () => {
    const { terminalId } = await client.command({ type: "terminal.open", sessionId: "session-done", cols: 80, rows: 24 }) as { terminalId: string };
    await waitFor(() => client.getState().snapshot!.terminals.some((terminal) => terminal.id === terminalId), "terminal");
    const first = await client.readTerminal(terminalId, 0);
    await client.typeTerminal({ action: "input", terminalId, data: "echo generated\r" });
    const next = await client.readTerminal(terminalId, first.nextOffset);
    expect(next.baseOffset).toBe(first.nextOffset);
    expect(next.data).toContain("ran: echo generated");
    await client.command({ type: "terminal.close", terminalId });
    await expect(client.typeTerminal({ action: "input", terminalId, data: "x" })).rejects.toMatchObject({ code: "terminal_missing" });
  });

  it("reads the agent's commands and one command's output, and nothing else", async () => {
    const activity = await client.agentCommands("session-done");
    expect(activity.entries.map((entry) => entry.subject)).toEqual(["npm test -- fixtures", "wc -l README.md"]);
    expect((await client.agentCommandOutput("session-done", "activity-1")).content?.text).toBe("12 README.md\n");
  });

  it("registers and removes this phone's push subscription", async () => {
    expect(await client.pushKey()).toMatchObject({ subscribed: false });
    await client.pushSubscribe({ endpoint: "https://push.example.invalid/generated", keys: { p256dh: "generated-key", auth: "generated-auth" } });
    expect(gateway.pushSubscriptions()).toEqual([credential.deviceId]);
    expect((await client.pushKey()).subscribed).toBe(true);
    await client.pushUnsubscribe();
    expect(gateway.pushSubscriptions()).toEqual([]);
  });

  it.each(["project-sample", null])("starts a session in project %s and sends its first prompt", async (projectId) => {
    const { id } = await client.command({ type: "session.create", projectId });
    await waitFor(() => Boolean(session(id!)), "new session");
    expect(session(id!)).toMatchObject({ projectId, status: "idle", messages: [] });
    const editor = new DraftEditor(client, id!, session(id!).draft);
    editor.edit("Plan the demo.");
    await editor.send("auto");
    editor.dispose();
    await waitFor(() => session(id!).messages.at(-1)?.text === "Plan the demo.", "first prompt");
  });

  it("refuses a new session in an unknown project", async () => {
    await expect(client.command({ type: "session.create", projectId: "project-removed" })).rejects.toMatchObject({ code: "project_not_found" });
    expect(gateway.snapshot().sessions).toHaveLength(4);
  });

  it("steers, sends queued prompts now and stops running work", async () => {
    const editor = new DraftEditor(client, "session-running", session("session-running").draft);
    editor.edit("Keep it short.");
    await editor.send("steer");
    editor.dispose();
    await client.command({ type: "queue.send-now", sessionId: "session-running", messageId: "queued-1", expectedRevision: session("session-running").queueRevision });
    await client.command({ type: "session.stop", sessionId: "session-running" });
    await waitFor(() => session("session-running").status === "stopped", "stopped");
    expect(session("session-running").queue).toEqual([]);
  });

  const queue = async (text: string) => {
    const editor = new DraftEditor(client, "session-running", session("session-running").draft);
    editor.edit(text);
    try { await sendPrompt(client, editor, "queue"); return editor.getState(); } finally { editor.dispose(); }
  };
  const queued = () => gateway.snapshot().sessions.find((entry) => entry.id === "session-running")!.queue.map((item) => item.text);

  it("queues a prompt without waiting for a slow snapshot", async () => {
    const release = gateway.holdSnapshots();
    try {
      expect(await queue("Then update the changelog.")).toMatchObject({ text: "", dirty: false, conflict: false, error: null });
      expect(queued()).toContain("Then update the changelog.");
    } finally { release(); }
    await waitFor(() => session("session-running").queue.length === 2, "queued prompt on the phone");
  });

  it("queues a prompt once and stays connected when a snapshot read fails", async () => {
    gateway.dropSnapshots(1);
    expect(await queue("Then update the changelog.")).toMatchObject({ text: "", conflict: false, error: null });
    await waitFor(() => session("session-running").queue.length === 2, "queued prompt on the phone");
    expect(client.getState()).toMatchObject({ status: "connected", error: null });
    expect(gateway.commands.filter((entry) => entry.command.type === "message.send")).toHaveLength(1);
  });

  it("waits for a pending receipt instead of reporting a lost reply as a failure", async () => {
    const { draft } = session("session-running");
    await client.command({ type: "draft.save", sessionId: "session-running", expectedRevision: draft.revision, text: "One more thing.", attachments: [] });
    gateway.dropNextReply(2);
    await client.command({ type: "message.send", sessionId: "session-running", expectedRevision: draft.revision + 1, delivery: "queue" });
    expect(queued().filter((text) => text === "One more thing.")).toHaveLength(1);
  });

  it("reads few snapshots while a session streams events", async () => {
    const before = gateway.snapshotReads();
    for (let burst = 0; burst < 10; burst++) { gateway.streamEvents(5); await new Promise((resolve) => setTimeout(resolve, 60)); }
    await waitFor(() => client.getState().snapshot?.seq === gateway.snapshot().seq, "latest snapshot");
    expect(gateway.snapshotReads() - before).toBeLessThanOrEqual(5);
  });

  it("opens one fresh event stream when the phone resumes, even with a snapshot read stuck", async () => {
    const release = gateway.holdSnapshots(), reads = gateway.snapshotReads();
    gateway.streamEvents(1);
    await waitFor(() => gateway.snapshotReads() > reads, "stuck read");
    gateway.holdSnapshots()();
    await client.resume();
    release();
    await waitFor(() => client.getState().status === "connected" && gateway.liveSockets() === 1, "resumed stream");
    gateway.streamEvents(1);
    await waitFor(() => client.getState().snapshot?.seq === gateway.snapshot().seq, "events after resume");
  });

  it("answers questions and approvals as the actual user", async () => {
    await client.command({ type: "question.answer", questionId: "question-1", expectedRevision: 1, text: "demo-widget.ts" });
    await client.command({ type: "approval.respond", sessionId: "session-approval", approvalId: "approval-1", allow: false });
    await waitFor(() => !session("session-approval").pendingApproval && !session("session-question").pendingQuestionId, "answers applied");
    expect(session("session-approval").messages.at(-1)?.text).toBe("Denied shell from Test phone.");
  });

  it("rejects a stale answer instead of overwriting another client's choice", async () => {
    await client.command({ type: "question.answer", questionId: "question-1", expectedRevision: 1, text: "demo-widget.ts" });
    await expect(client.command({ type: "question.answer", questionId: "question-1", expectedRevision: 1, text: "DemoWidget.ts" })).rejects.toMatchObject({ code: "question_closed" });
  });

  it("refuses out-of-scope commands on the device and at the gateway", async () => {
    await expect(client.command({ type: "provider.logout" })).rejects.toMatchObject({ code: "phone_scope" });
    const response = await fetch(`${gateway.origin}/phone/v1/commands`, {
      method: "POST", headers: { Authorization: `Bearer ${credential.token}`, "X-Moguri-Profile": credential.profileId, "Content-Type": "application/json" },
      body: JSON.stringify({ id: crypto.randomUUID(), profileId: credential.profileId, command: { type: "policy.set", allowedEnvs: ["Local"] } }),
    });
    expect(response.status).toBe(403);
    expect(gateway.commands).toEqual([]);
  });

  it("refuses requests without a device credential or for another profile", async () => {
    const forged = await fetch(`${gateway.origin}/phone/v1/snapshot`, { headers: { "Tailscale-User-Login": "someone@example.invalid" } });
    expect(forged.status).toBe(401);
    const other = await fetch(`${gateway.origin}/phone/v1/snapshot`, { headers: { Authorization: `Bearer ${credential.token}`, "X-Moguri-Profile": "another-profile" } });
    expect(other.status).toBe(403);
  });

  it("drops the live stream on revocation and reports it once", async () => {
    let revoked: string | null = null;
    client.onRevoked((message) => { revoked = message; });
    expect(gateway.liveSockets()).toBe(1);
    gateway.revoke(credential.deviceId);
    await waitFor(() => revoked !== null, "revocation notice");
    expect(revoked).toMatch(/unpaired/);
    expect(gateway.liveSockets()).toBe(0);
    expect(client.getState().status).toBe("disconnected");
  });

  it("reconnects with a fresh snapshot and never resends a command", async () => {
    await client.command({ type: "attention.acknowledge", attentionIds: ["attention-q"] });
    const sent = gateway.commands.length;
    const second = new PhoneClient(gateway.origin, credential);
    await second.connect();
    await waitFor(() => second.getState().status === "connected", "second connection");
    expect(second.getState().snapshot?.attention.find((entry) => entry.id === "attention-q")?.acknowledged).toBe(true);
    second.disconnect();
    expect(gateway.commands.length).toBe(sent);
  });
});
