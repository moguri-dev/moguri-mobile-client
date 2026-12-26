import type { ModelInfo, Snapshot } from "@moguri-dev/sdk";
import { describe, expect, it } from "vitest";
import { fixtureSnapshot } from "../scripts/fake-gateway/fixtures.ts";
import { modelGroups, searchModelGroups, type ModelGroup } from "../src/ui/model-groups.ts";

const model = (id: string, name: string, change: Partial<ModelInfo> = {}): ModelInfo => ({ id, name, contextWindow: 100_000, imageInput: false, ...change });
const shape = (groups: ModelGroup[]) => groups.map((group) => [group.name, group.models.map((entry) => entry.id)]);

describe("the groups of the model picker", () => {
  const snapshot = fixtureSnapshot();
  it("puts each model under its provider, providers in the order their first model appears", () => {
    expect(shape(modelGroups(snapshot, snapshot.provider.models))).toEqual([
      ["Fixture Cloud", ["fixture-model", "fixture-small"]], ["Fixture Desk", ["fixture-local", "fixture-desk-small"]], ["Moguri", ["kupo"]],
    ]);
    const desk = snapshot.provider.models.filter((entry) => entry.providerId === "fixture-desk"), cloud = snapshot.provider.models.filter((entry) => entry.providerId === "fixture-cloud");
    expect(modelGroups(snapshot, [...desk, ...cloud]).map((group) => group.id)).toEqual(["fixture-desk", "fixture-cloud"]);
  });
  it("lists a model two providers offer under both, each with its own ID", () => {
    const small = modelGroups(snapshot, snapshot.provider.models).flatMap((group) => group.models.filter((entry) => entry.name === "Fixture Small").map((entry) => [group.name, entry.id]));
    expect(small).toEqual([["Fixture Cloud", "fixture-small"], ["Fixture Desk", "fixture-desk-small"]]);
  });
  it("finds the provider the way the computer does when a model names none", () => {
    const { catalogue: _catalogue, ...provider } = snapshot.provider, bare: Pick<Snapshot, "provider"> = { provider };
    expect(shape(modelGroups(bare, [model("plain", "Plain"), model("signed", "Signed", { source: "copilot" }), model("lost", "Lost", { providerId: "gone" }), model("agent", "Agent", { source: "codex-agent" })])))
      .toEqual([["GitHub Copilot", ["plain", "signed"]], ["Other provider", ["lost", "agent"]]]);
    const named = { provider: { ...snapshot.provider, catalogue: { models: [], providers: [{ ...snapshot.provider.catalogue!.providers[0]!, id: "copilot-account", name: "Generated Copilot", scope: "copilot" as const }] } } };
    expect(shape(modelGroups(named, [model("plain", "Plain")]))).toEqual([["Generated Copilot", ["plain"]]]);
  });
  it("keeps leading groups in front, so a group that is no provider can list a model again", () => {
    const starred: ModelGroup = { id: "starred", name: "Starred", models: [snapshot.provider.models[2]!] };
    expect(shape(modelGroups(snapshot, snapshot.provider.models, [starred])).slice(0, 2)).toEqual([["Starred", ["fixture-local"]], ["Fixture Cloud", ["fixture-model", "fixture-small"]]]);
  });
  it("has no groups without models", () => {
    expect(modelGroups(snapshot, [])).toEqual([]);
  });
});

describe("searching the model picker", () => {
  const snapshot = fixtureSnapshot(), groups = modelGroups(snapshot, snapshot.provider.models);
  it("keeps every group and its order for a blank query", () => {
    expect(shape(searchModelGroups(groups, "  "))).toEqual(shape(groups));
  });
  it("keeps the provider headings and drops the groups without a match", () => {
    expect(shape(searchModelGroups(groups, "small"))).toEqual([["Fixture Cloud", ["fixture-small"]], ["Fixture Desk", ["fixture-desk-small"]]]);
    expect(shape(searchModelGroups(groups, "kupo"))).toEqual([["Moguri", ["kupo"]]]);
  });
  it("finds models by the name of their provider, and by every typed word", () => {
    expect(shape(searchModelGroups(groups, "desk"))).toEqual([["Fixture Desk", ["fixture-local", "fixture-desk-small"]]]);
    expect(shape(searchModelGroups(groups, "cloud SMALL"))).toEqual([["Fixture Cloud", ["fixture-small"]]]);
  });
  it("puts a name that starts with the word before one that only contains it", () => {
    const ranked = searchModelGroups([{ id: "p", name: "Generated", models: [model("b", "Sample Beta"), model("a", "Beta Sample")] }], "beta");
    expect(ranked[0]!.models.map((entry) => entry.id)).toEqual(["a", "b"]);
  });
  it("is empty when nothing matches", () => {
    expect(searchModelGroups(groups, "no such model")).toEqual([]);
  });
});
