// @vitest-environment node
import { isAskMoguriSession, type Controls, type Session } from "@moguri-dev/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PhoneClient } from "../src/gateway/client.ts";
import type { FakeGateway } from "../scripts/fake-gateway/server.ts";
import { connectedPhone, waitFor } from "./support.ts";

describe("session options, Ask Moguri and the computer's versions through the gateway", () => {
  let gateway: FakeGateway, client: PhoneClient, close: () => Promise<void>;
  beforeEach(async () => { ({ gateway, client, close } = await connectedPhone()); });
  afterEach(() => close());
  const session = (id: string): Session => gateway.snapshot().sessions.find((entry) => entry.id === id)!;
  const configure = (id: string, controls: Controls, expectedRevision = session(id).revision) => client.command({ type: "session.configure", sessionId: id, expectedRevision, controls });

  it("starts a session with the chosen model, effort, context window, Env and budget", async () => {
    const overrides = { modelId: "fixture-model", modelOptions: { thinkingEffort: "high" as const, contextWindow: 100_000 }, env: "Sandbox" as const, budget: { kind: "limited" as const, tokens: 50_000, basis: "estimate" as const } };
    const { id } = await client.command({ type: "session.create", projectId: "project-sample", overrides });
    expect(session(id!).controls).toMatchObject({ ...overrides, autonomy: "Manual" });
  });

  it("keeps the computer's effort when only the model is chosen and that model supports it", async () => {
    const { id } = await client.command({ type: "session.create", projectId: null, overrides: { modelId: "fixture-small" } });
    expect(session(id!).controls).toMatchObject({ modelId: "fixture-small", preferredThinkingEffort: "medium" });
    expect(session(id!).controls.modelOptions).toBeUndefined();
  });

  it.each([
    ["model_unavailable", { modelId: "fixture-retired" }], ["model_env", { modelId: "fixture-local", env: "Sandbox" as const }],
    ["model_thinking", { modelId: "fixture-small", modelOptions: { thinkingEffort: "high" as const } }], ["model_context", { modelId: "fixture-local", modelOptions: { contextWindow: 100_000 } }],
    ["env_denied", { env: "Remote" as const }], ["budget_policy", { budget: { kind: "limited" as const, basis: "estimate" as const } }],
    ["budget_limit", { budget: { kind: "limited" as const, tokens: 1, usd: 0.0000001, basis: "estimate" as const } }],
  ])("refuses a new session with %s and creates nothing", async (code, overrides) => {
    const before = gateway.snapshot().sessions.length;
    await expect(client.command({ type: "session.create", projectId: null, overrides })).rejects.toMatchObject({ code });
    expect(gateway.snapshot().sessions).toHaveLength(before);
  });

  it("changes a running session's options at its exact revision", async () => {
    const current = session("session-done").controls;
    await configure("session-done", { ...current, modelId: "fixture-local", modelOptions: { thinkingEffort: "xhigh", contextWindow: 64_000 }, budget: { kind: "limited", usd: 2.5, basis: "estimate" } });
    expect(session("session-done").controls).toMatchObject({ modelId: "fixture-local", modelOptions: { thinkingEffort: "xhigh", contextWindow: 64_000 }, budget: { kind: "limited", usd: 2.5 }, autonomy: "Manual" });
  });

  it("refuses a change at an old revision, during a turn, of a locked control or to something the computer does not offer", async () => {
    const done = session("session-done").controls;
    await expect(configure("session-done", { ...done, modelId: "fixture-small" }, 0)).rejects.toMatchObject({ code: "revision_conflict" });
    await expect(configure("session-running", { ...session("session-running").controls, modelId: "fixture-small" })).rejects.toMatchObject({ code: "turn_active" });
    await expect(configure("session-done", { ...done, autonomy: "Autopilot Max" })).rejects.toMatchObject({ code: "phone_scope" });
    await expect(configure("session-done", { ...done, automaticApprovals: true })).rejects.toMatchObject({ code: "phone_scope" });
    await expect(configure("session-done", { ...done, verbosity: "minimal" })).rejects.toMatchObject({ code: "phone_scope" });
    await expect(configure("session-done", { ...done, env: "Remote" })).rejects.toMatchObject({ code: "env_denied" });
    gateway.withdrawModel("fixture-small");
    await expect(configure("session-done", { ...done, modelId: "fixture-small", modelOptions: {} })).rejects.toMatchObject({ code: "model_unavailable" });
    expect(session("session-done").controls).toEqual(done);
  });

  it("never asks the computer to remember the model for new chats", async () => {
    const controls = session("session-done").controls;
    await expect(client.command({ type: "session.configure", sessionId: "session-done", expectedRevision: session("session-done").revision, controls, rememberModelSelection: true })).rejects.toMatchObject({ code: "phone_scope" });
    expect(gateway.commands).toHaveLength(0);
  });

  it("starts Ask Moguri as a free chat on Local, and says why it cannot", async () => {
    const { id } = await client.command({ type: "session.create", projectId: null, reference: "moguri" });
    expect(isAskMoguriSession(session(id!))).toBe(true);
    expect(isAskMoguriSession(session("session-done"))).toBe(false);
    await expect(client.command({ type: "session.create", projectId: null, reference: "moguri", overrides: { env: "Sandbox" } })).rejects.toMatchObject({ code: "moguri_reference_env" });
    gateway.withoutReference();
    await expect(client.command({ type: "session.create", projectId: null, reference: "moguri" })).rejects.toMatchObject({ code: "moguri_reference_missing" });
  });

  it("reads Kupo's efforts, windows and modes only for a session that selected Kupo", async () => {
    const fixed = await client.query({ type: "routing.options", sessionId: "session-done" });
    expect(fixed.report).toMatchObject({ available: false, thinkingLevels: [] });
    await configure("session-done", { ...session("session-done").controls, modelId: "kupo", kupoMode: "balanced", modelOptions: {} });
    const { report } = await client.query({ type: "routing.options", sessionId: "session-done" });
    expect(report).toMatchObject({ available: true, thinkingLevels: ["low", "medium", "high"], windows: { values: [200_000, 100_000] } });
    const { modes } = await client.query({ type: "routing.modes", sessionId: "session-done" });
    expect(modes.filter((mode) => mode.available).map((mode) => mode.mode)).toEqual(["balanced", "savings", "dynamic"]);
  });

  it("learns which Moguri the computer runs from the snapshot, on the route and on the event stream", async () => {
    expect(client.getState().snapshot?.hostVersions).toEqual({ sdk: "0.36.0", app: "0.36.0" });
    gateway.reportVersions({ sdk: "0.36.1", app: null });
    gateway.streamEvents(1);
    await waitFor(() => client.getState().snapshot?.hostVersions?.sdk === "0.36.1", "the new versions");
    expect(client.getState().snapshot?.hostVersions?.app).toBeNull();
  });
});
