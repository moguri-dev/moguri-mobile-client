import type { Controls, RoutingTurn, Snapshot } from "@moguri-dev/sdk";
import { describe, expect, it } from "vitest";
import { NO_FILTERS, conversationItems, decisionTime, inboxEntries, kupoDecisionModel, kupoDecisions, movedQueue, openQuestions, projectName, sessionOptions, sessionRows, startupOptions, toolSummary } from "../src/ui/model.ts";
import { fixtureSnapshot } from "../scripts/fake-gateway/fixtures.ts";

describe("view model", () => {
  it("lists sessions that need you first", () => {
    const rows = sessionRows(fixtureSnapshot());
    expect(rows.slice(0, 2).every((row) => row.needsYou)).toBe(true);
    expect(rows.map((row) => row.session.id).slice(2)).toEqual(["session-done", "session-running"]);
  });
  it("shows active inbox items newest first with their session titles", () => {
    expect(inboxEntries(fixtureSnapshot()).map((entry) => [entry.attention.reason, entry.title])).toEqual([
      ["approval", "Run the fixture test suite"], ["question", "Rename the sample widget"],
    ]);
  });
  it("names the project of each session and leaves free chats without one", () => {
    const snapshot = fixtureSnapshot();
    expect(sessionRows(snapshot).map((row) => row.project)).toEqual(Array(4).fill("sample-project"));
    expect(inboxEntries(snapshot).map((entry) => entry.project)).toEqual(["sample-project", "sample-project"]);
    expect(projectName(snapshot, { projectId: null })).toBeNull();
    expect(projectName(snapshot, { projectId: "project-removed" })).toBeNull();
  });
  it("folds tool results between messages and names what each step did", () => {
    const items = conversationItems(fixtureSnapshot().sessions.find((session) => session.id === "session-done")!.messages);
    expect(items.map((item) => item.kind === "tools" ? item.steps.map(toolSummary) : item.kind === "message" ? item.message.id : item.id)).toEqual(["m5a", ["wc -l README.md", "npm run lint"], "m5"]);
  });
  it("moves a queued prompt one place and stops at the ends", () => {
    const queue = ["a", "b", "c"].map((id) => ({ id }));
    expect(movedQueue(queue, "b", -1)).toEqual(["b", "a", "c"]);
    expect(movedQueue(queue, "b", 1)).toEqual(["a", "c", "b"]);
    expect(movedQueue(queue, "a", -1)).toEqual(["a", "b", "c"]);
    expect(movedQueue(queue, "c", 1)).toEqual(["a", "b", "c"]);
  });
  it("finds only open questions of one session", () => {
    expect(openQuestions(fixtureSnapshot(), "session-question").map((question) => question.id)).toEqual(["question-1"]);
    expect(openQuestions(fixtureSnapshot(), "session-done")).toEqual([]);
  });
  it("searches sessions by title and project without minding case, accents or word order", () => {
    const snapshot = fixtureSnapshot();
    snapshot.sessions[0]!.title = "Révision du café";
    const found = (query: string) => sessionRows(snapshot, { ...NO_FILTERS, query }).map((row) => row.session.id);
    expect(found("revision CAFE")).toEqual([snapshot.sessions[0]!.id]);
    expect(found("café révision")).toEqual([snapshot.sessions[0]!.id]);
    expect(found("sämple-project")).toHaveLength(4);
    expect(found("revision nowhere")).toEqual([]);
    expect(found("  ")).toHaveLength(4);
  });
  it("searches a free chat by its title alone", () => {
    const snapshot = fixtureSnapshot();
    Object.assign(snapshot.sessions[0]!, { projectId: null, title: "Loose thoughts" });
    expect(sessionRows(snapshot, { ...NO_FILTERS, query: "loose" }).map((row) => row.project)).toEqual([null]);
    expect(sessionRows(snapshot, { ...NO_FILTERS, query: "loose sample" })).toEqual([]);
  });
});

describe("what a session runs with", () => {
  const options = (controls: Partial<Controls>, change: (snapshot: Snapshot) => void = () => {}) => {
    const snapshot = fixtureSnapshot();
    change(snapshot);
    return sessionOptions(snapshot, { env: "Local", modelId: "fixture-model", autonomy: "Manual", budget: { kind: "unlimited" }, ...controls });
  };
  it("names the model, the chosen effort and where it runs", () => {
    expect(options({ modelOptions: { thinkingEffort: "high" } })).toEqual({ model: "Fixture Model", effort: "High", env: "Local" });
    expect(options({ modelOptions: { thinkingEffort: "xhigh" } }).effort).toBe("Extra high");
  });
  it("says so when the effort is left to the model, its provider or Kupo", () => {
    expect(options({}).effort).toBe("Model default");
    expect(options({ modelId: "fixture-small", modelOptions: { thinkingEffort: "high" } })).toMatchObject({ model: "Fixture Small", effort: "Provider controlled" });
    expect(options({ modelOptions: { thinkingEffort: "high" } }, (snapshot) => { snapshot.provider.models[0]!.synthetic = true; }).effort).toBe("Chosen by Kupo");
  });
  it("never guesses a model the computer did not send", () => {
    expect(options({ modelId: null })).toMatchObject({ model: "Not selected", effort: "Not selected" });
    expect(options({ modelId: "model-gone", modelOptions: { thinkingEffort: "low" } })).toMatchObject({ model: "model-gone", effort: "Low" });
  });
});

describe("what a new session starts with", () => {
  it("uses the computer's defaults, and a project's own where it sets them", () => {
    const snapshot = fixtureSnapshot();
    expect(startupOptions(snapshot, null)).toEqual({ model: "Fixture Model", effort: "Medium", env: "Local" });
    expect(startupOptions(snapshot, "project-sample")).toEqual(startupOptions(snapshot, null));
    expect(startupOptions(snapshot, "project-garden")).toEqual({ model: "Fixture Small", effort: "Provider controlled", env: "Local" });
  });
  it("prefers the profile's default over the global one", () => {
    const snapshot = fixtureSnapshot();
    snapshot.settings.values.startup.profile = { modelId: "fixture-small" };
    expect(startupOptions(snapshot, null).model).toBe("Fixture Small");
    expect(startupOptions(snapshot, "project-garden").model).toBe("Fixture Small");
  });
  it("says nothing is selected when no default is set", () => {
    const snapshot = fixtureSnapshot();
    snapshot.settings.values.startup.global = {};
    expect(startupOptions(snapshot, null)).toMatchObject({ model: "Not selected", effort: "Not selected" });
  });
});

describe("who decides for Kupo", () => {
  const controls = (modelId: string | null) => ({ env: "Local", modelId, autonomy: "Manual", budget: { kind: "unlimited" } }) as Controls;
  const chosen = (kupo: object, modelId: string | null = "kupo") => {
    const snapshot = fixtureSnapshot();
    Object.assign(snapshot.settings.values, { kupo });
    return kupoDecisionModel(snapshot, controls(modelId));
  };
  const decision = { modelId: "fixture-local", location: "local" as const, latencyMs: 7300, warnings: [] };
  const routing = (turnId: string, change: Partial<RoutingTurn> = {}) => ({ sessionId: "session-done", turnId, decision, ...change }) as RoutingTurn;

  it("names the saved model, says Automatic when none is saved, and its ID when the computer no longer offers it", () => {
    expect(chosen({ workflow: "auto" })).toBe("Automatic");
    expect(chosen({ workflow: "auto", decisionModelId: null })).toBe("Automatic");
    expect(chosen({ workflow: "auto", decisionModelId: "fixture-local" })).toBe("Fixture Local Only");
    expect(chosen({ workflow: "auto", decisionModelId: "model-gone" })).toBe("model-gone");
  });
  it("says nothing for another model or another routing policy", () => {
    expect(chosen({ workflow: "auto" }, "fixture-model")).toBeNull();
    expect(chosen({ workflow: "auto" }, null)).toBeNull();
    expect(chosen({ workflow: "single" })).toBeNull();
  });
  it("puts a finished turn's decision after its last message, and none on a running turn or another session's", () => {
    const { messages } = fixtureSnapshot().sessions.find((session) => session.id === "session-done")!;
    const kinds = (turnId: string | null, routings: RoutingTurn[]) => conversationItems(messages, kupoDecisions({ routings }, { id: "session-done", turnId })).map((item) => item.kind);
    expect(kinds(null, [routing("turn-d")])).toEqual(["message", "tools", "message", "decision"]);
    expect(kinds("turn-d", [routing("turn-d")])).not.toContain("decision");
    expect(kinds(null, [routing("turn-d", { sessionId: "session-running" }), { sessionId: "session-done", turnId: "turn-d" } as RoutingTurn])).not.toContain("decision");
  });
  it("words the time it took", () => {
    expect([decisionTime(240), decisionTime(7300)]).toEqual(["240 ms", "7.3 s"]);
  });
});
