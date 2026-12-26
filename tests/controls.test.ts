import type { Controls, Snapshot } from "@moguri-dev/sdk";
import { describe, expect, it } from "vitest";
import { fixtureSnapshot } from "../scripts/fake-gateway/fixtures.ts";
import { budgetLabel, choicesFor, envChoices, overridesFor, parseBudget, startupControls, windowLabel, withBudget, withEffort, withEnv, withKupoMode, withModel, withWindow } from "../src/ui/controls.ts";

const snapshot = fixtureSnapshot();
const base: Controls = { env: "Local", modelId: "fixture-model", autonomy: "Guided", automaticApprovals: false, verbosity: "detailed", budget: { kind: "unlimited" }, modelOptions: { thinkingEffort: "medium" } };
const locked = { autonomy: "Guided", automaticApprovals: false, verbosity: "detailed" };

describe("the choices a phone offers for a session's options", () => {
  it("offers only the models of the session's Env, each with its own efforts and context windows", () => {
    const local = choicesFor(snapshot, base, null), sandbox = choicesFor(snapshot, { ...base, env: "Sandbox" }, null);
    expect(local.models.map((model) => model.id)).toEqual(["fixture-model", "fixture-small", "fixture-local", "fixture-desk-small", "kupo"]);
    expect(sandbox.models.map((model) => model.id)).toEqual(["fixture-model", "fixture-small", "kupo"]);
    expect(local).toMatchObject({ efforts: ["low", "medium", "high"], windows: [200_000, 100_000], kupo: false });
    expect(choicesFor(snapshot, { ...base, modelId: "fixture-small" }, null)).toMatchObject({ efforts: [], windows: [32_000, 16_000] });
    expect(choicesFor(snapshot, { ...base, modelId: "fixture-local" }, null)).toMatchObject({ efforts: ["high", "xhigh"], windows: [400_000, 200_000, 64_000] });
  });
  it("offers nothing for a model the computer no longer has, and never another one in its place", () => {
    expect(choicesFor(snapshot, { ...base, modelId: "fixture-retired" }, null)).toMatchObject({ model: null, efforts: [], windows: [] });
    expect(choicesFor(snapshot, { ...base, modelId: null }, null)).toMatchObject({ model: null, efforts: [], windows: [] });
  });
  it("takes Kupo's windows and modes from the routing reads, offers none before they arrive and never an effort", () => {
    const kupo = { ...base, modelId: "kupo" };
    expect(choicesFor(snapshot, kupo, null)).toMatchObject({ kupo: true, efforts: [], windows: [], modes: [] });
    const routing = { options: { available: true, thinkingLevels: ["low", "high"], windows: { source: "provider", values: [200_000] } }, modes: [{ mode: "balanced", available: true }, { mode: "performance", available: false }] };
    expect(choicesFor(snapshot, kupo, routing as never)).toMatchObject({ efforts: [], windows: [200_000], modes: ["balanced"] });
    expect(choicesFor(snapshot, kupo, { ...routing, options: { ...routing.options, available: false } } as never)).toMatchObject({ windows: [], modes: [] });
    expect(choicesFor(snapshot, base, routing as never)).toMatchObject({ efforts: ["low", "medium", "high"], modes: [] });
  });
  it("offers the Envs the computer's policy allows, and says why one is not ready", () => {
    expect(envChoices(snapshot)).toEqual([{ env: "Local", label: "Local", ready: true, reason: "" }, { env: "Sandbox", label: "Sandbox", ready: true, reason: "" }]);
    const remote = { ...snapshot, policy: { ...snapshot.policy, allowedEnvs: ["Local", "Remote"] } } as Snapshot;
    expect(envChoices(remote)[1]).toEqual({ env: "Remote", label: "Remote host", ready: false, reason: "No remote host is set up." });
  });
});

describe("changing one option", () => {
  it("never changes autonomy, automatic approvals or verbosity", () => {
    const model = snapshot.provider.models.find((entry) => entry.id === "fixture-local")!;
    for (const changed of [withModel(base, model), withEffort(base, "high"), withWindow(base, 100_000), withEnv(snapshot, base, "Sandbox"), withBudget(base, { kind: "limited", tokens: 5, basis: "estimate" }), withKupoMode(base, "savings")]) {
      expect(changed).toMatchObject(locked);
    }
  });
  it("keeps the preferred effort for a model that supports it and drops the window, which belongs to the old model", () => {
    const local = snapshot.provider.models.find((entry) => entry.id === "fixture-local")!, small = snapshot.provider.models.find((entry) => entry.id === "fixture-small")!;
    expect(withModel({ ...base, modelOptions: { thinkingEffort: "high", contextWindow: 100_000 } }, local)).toMatchObject({ modelId: "fixture-local", modelOptions: { thinkingEffort: "high" } });
    const none = withModel(base, small);
    expect(none.modelOptions).toBeUndefined();
    expect(none).toMatchObject({ modelId: "fixture-small", preferredThinkingEffort: "medium" });
    expect(withModel(base, snapshot.provider.models.find((entry) => entry.id === "kupo")!)).toMatchObject({ modelId: "kupo", kupoMode: "balanced" });
  });
  it("sets and clears the effort and the window without touching the other one", () => {
    const both = withWindow(withEffort(base, "high"), 100_000);
    expect(both.modelOptions).toEqual({ thinkingEffort: "high", contextWindow: 100_000 });
    expect(withEffort(both, null).modelOptions).toEqual({ contextWindow: 100_000 });
    expect(withWindow(withEffort(both, null), null).modelOptions).toBeUndefined();
    expect(withEffort({ ...base, preferredThinkingEffort: "xhigh" }, "low").preferredThinkingEffort).toBeUndefined();
  });
  it("clears a model the new Env does not offer instead of picking another", () => {
    expect(withEnv(snapshot, base, "Sandbox")).toMatchObject({ env: "Sandbox", modelId: "fixture-model", modelOptions: { thinkingEffort: "medium" } });
    const cleared = withEnv(snapshot, { ...base, modelId: "fixture-local", modelOptions: { thinkingEffort: "high" } }, "Sandbox");
    expect(cleared).toMatchObject({ env: "Sandbox", modelId: null });
    expect(cleared.modelOptions).toBeUndefined();
  });
});

describe("a new session's choices", () => {
  it("resolves the computer's defaults the way the service does", () => {
    expect(startupControls(snapshot, null)).toMatchObject({ modelId: "fixture-model", modelOptions: { thinkingEffort: "medium" }, env: "Local" });
    expect(startupControls(snapshot, "project-garden")).toMatchObject({ modelId: "fixture-small" });
  });
  it("sends nothing when nothing was chosen, and only what differs otherwise", () => {
    const defaults = startupControls(snapshot, null);
    expect(overridesFor(defaults, defaults)).toBeUndefined();
    expect(overridesFor(defaults, withEnv(snapshot, defaults, "Sandbox"))).toEqual({ env: "Sandbox" });
    expect(overridesFor(defaults, withBudget(defaults, { kind: "limited", usd: 3, basis: "estimate" }))).toEqual({ budget: { kind: "limited", usd: 3, basis: "estimate" } });
  });
  it("names the model with an effort or a window, because those were chosen for that model", () => {
    const defaults = startupControls(snapshot, null);
    expect(overridesFor(defaults, withEffort(defaults, "high"))).toEqual({ modelId: "fixture-model", modelOptions: { thinkingEffort: "high" } });
    expect(overridesFor(defaults, withEffort(defaults, null))).toEqual({ modelId: "fixture-model", modelOptions: {} });
    expect(overridesFor(defaults, withModel(defaults, snapshot.provider.models.find((entry) => entry.id === "kupo")!))).toEqual({ modelId: "kupo", modelOptions: {}, kupoMode: "balanced", preferredThinkingEffort: "medium" });
  });
  it("never puts a locked control into the overrides", () => {
    const defaults = startupControls(snapshot, null);
    expect(overridesFor(defaults, { ...withEffort(defaults, "high"), autonomy: "Autopilot Max", automaticApprovals: true, verbosity: "minimal" })).toEqual({ modelId: "fixture-model", modelOptions: { thinkingEffort: "high" } });
  });
});

describe("budget and window wording", () => {
  it("reads a typed budget and refuses one without a positive limit", () => {
    expect(parseBudget("", "")).toEqual({ budget: null, error: "Type a token limit, a USD limit or both." });
    expect(parseBudget("50000", "")).toEqual({ budget: { kind: "limited", tokens: 50_000, basis: "estimate" }, error: null });
    expect(parseBudget("", "2.50")).toEqual({ budget: { kind: "limited", usd: 2.5, basis: "estimate" }, error: null });
    expect(parseBudget("1000", "0,75").budget).toEqual({ kind: "limited", tokens: 1000, usd: 0.75, basis: "estimate" });
    for (const [tokens, usd] of [["0", ""], ["1.5", ""], ["-3", ""], ["abc", ""], ["", "0"], ["", "-1"], ["", "x"]]) expect(parseBudget(tokens!, usd!).budget).toBeNull();
  });
  it("says what a budget and a window are", () => {
    expect([budgetLabel(null), budgetLabel({ kind: "unlimited" })]).toEqual(["No session limit", "No session limit"]);
    expect(budgetLabel({ kind: "limited", tokens: 50_000, usd: 2.5, basis: "estimate" })).toBe("50,000 tokens or $2.50");
    expect(budgetLabel({ kind: "limited", usd: 0.004 })).toBe("$0.004");
    expect([windowLabel(200_000), windowLabel(32_768), windowLabel(1_000_000)]).toEqual(["200K tokens", "32.8K tokens", "1M tokens"]);
  });
});
