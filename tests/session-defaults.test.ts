import type { Controls } from "@moguri-dev/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../scripts/fake-gateway/fixtures.ts";
import { overridesFor, startupControls } from "../src/ui/controls.ts";
import { loadSessionDefaults, savedControls, savedFrom, saveSessionDefaults, type SavedDefaults } from "../src/ui/session-defaults.ts";

const ORIGIN = "https://generated-laptop.example.ts.net", DEVICE = "device-generated", KEY = `moguri.phone.new-session.v1:${ORIGIN}:${DEVICE}`;
const snapshot = fixtureSnapshot(), general = startupControls(snapshot, null);
const custom: SavedDefaults = { env: "Local", modelId: "fixture-local", budget: { kind: "limited", tokens: 50_000, basis: "estimate" }, modelOptions: { thinkingEffort: "xhigh", contextWindow: 64_000 } };

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe("the defaults for new sessions saved on the phone", () => {
  it("saves a choice for one computer and one pairing, and reads it back", () => {
    saveSessionDefaults(ORIGIN, DEVICE, custom);
    expect(loadSessionDefaults(ORIGIN, DEVICE)).toEqual(custom);
    expect(loadSessionDefaults(ORIGIN, "device-other")).toBeNull();
    expect(loadSessionDefaults("https://generated-desktop.example.ts.net", DEVICE)).toBeNull();
  });
  it("goes back to the computer's defaults by forgetting the choice", () => {
    saveSessionDefaults(ORIGIN, DEVICE, custom);
    saveSessionDefaults(ORIGIN, DEVICE, null);
    expect(loadSessionDefaults(ORIGIN, DEVICE)).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });
  it("keeps only what a phone may choose", () => {
    const controls: Controls = { ...general, autonomy: "Autopilot", automaticApprovals: true, verbosity: "detailed", modelId: "fixture-small", env: "Sandbox" };
    expect(savedFrom(controls)).toEqual({ env: "Sandbox", modelId: "fixture-small", budget: general.budget, ...(general.modelOptions ? { modelOptions: general.modelOptions } : {}) });
    localStorage.setItem(KEY, JSON.stringify({ ...custom, autonomy: "Autopilot", automaticApprovals: true }));
    expect(loadSessionDefaults(ORIGIN, DEVICE)).toEqual(custom);
  });
  it.each([
    ["text that is not JSON", "{not json"], ["a list", "[]"], ["an unknown Env", JSON.stringify({ ...custom, env: "Mars" })], ["a model that is not text", JSON.stringify({ ...custom, modelId: 7 })],
    ["no budget", JSON.stringify({ env: "Local", modelId: null })], ["a limit of nothing", JSON.stringify({ ...custom, budget: { kind: "limited" } })],
    ["a negative limit", JSON.stringify({ ...custom, budget: { kind: "limited", tokens: -5 } })], ["an unknown effort", JSON.stringify({ ...custom, modelOptions: { thinkingEffort: "huge" } })],
    ["a broken context window", JSON.stringify({ ...custom, modelOptions: { contextWindow: 1.5 } })], ["an unknown Kupo mode", JSON.stringify({ ...custom, kupoMode: "fastest" })],
  ])("discards %s and says so in the log", (_name, stored) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.setItem(KEY, stored);
    expect(loadSessionDefaults(ORIGIN, DEVICE)).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(logged).toHaveBeenCalledOnce();
  });
});

describe("what a new session starts with when the phone has its own defaults", () => {
  it("uses the saved model, effort, context window, Env and budget, and leaves the locked options to the computer", () => {
    const { controls, notes } = savedControls(snapshot, general, custom);
    expect(notes).toEqual([]);
    expect(controls).toEqual({ ...general, ...custom });
    expect(controls).toMatchObject({ autonomy: general.autonomy });
    expect(overridesFor(general, controls)).toEqual({ modelId: "fixture-local", modelOptions: custom.modelOptions, budget: custom.budget });
  });
  it("sends nothing when the saved choice is what the computer does anyway", () => {
    const { controls, notes } = savedControls(snapshot, general, savedFrom(general));
    expect(notes).toEqual([]);
    expect(overridesFor(general, controls)).toBeUndefined();
  });
  it("falls back to the computer's default model when the saved one is no longer offered, and says so", () => {
    const { controls, notes } = savedControls(snapshot, general, { ...custom, modelId: "fixture-retired" });
    expect(controls).toMatchObject({ modelId: general.modelId, modelOptions: general.modelOptions, budget: custom.budget });
    expect(notes).toEqual(["The model you saved for new sessions is not offered by your computer right now. They use your computer's default model."]);
  });
  it("drops an effort or a context window the saved model no longer has", () => {
    const { controls, notes } = savedControls(snapshot, general, { ...custom, modelId: "fixture-small", modelOptions: { thinkingEffort: "xhigh", contextWindow: 64_000 } });
    expect(controls.modelId).toBe("fixture-small");
    expect(controls.modelOptions).toBeUndefined();
    expect(notes).toEqual([]);
  });
  it("stays on the computer's Env when the saved one is not allowed or not ready, and says so", () => {
    const { controls, notes } = savedControls(snapshot, general, { ...custom, env: "Remote", modelId: "fixture-model", modelOptions: {} });
    expect(controls.env).toBe(general.env);
    expect(notes).toEqual(["Remote host, which you saved for new sessions, is not available on your computer right now. They run on Local."]);
  });
});
