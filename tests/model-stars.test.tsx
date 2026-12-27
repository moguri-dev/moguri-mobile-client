import { claudeAgentModelInfo, ClientError, modelsForEnv, type Command, type Controls, type Snapshot } from "@moguri-dev/sdk";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../scripts/fake-gateway/fixtures.ts";
import type { PhoneClient } from "../src/gateway/client.ts";
import { overridesFor, withModel, withUltracode } from "../src/ui/controls.ts";
import { FavoriteModelsProvider } from "../src/ui/favorites.tsx";
import { modelGroups, starredGroup } from "../src/ui/model-groups.ts";
import { ModelPicker } from "../src/ui/ModelPicker.tsx";
import { savedControls, savedFrom } from "../src/ui/session-defaults.ts";
import { optionRows, OptionsSheet } from "../src/ui/SessionOptions.tsx";

const starredSnapshot = (favoriteModels: string[]): Snapshot => { const snapshot = fixtureSnapshot(); Object.assign(snapshot.settings.values, { favoriteModels }); return snapshot; };
function stubClient(snapshot: Snapshot) {
  const state = { snapshot };
  return { state, command: vi.fn(async (_command: Command) => ({})), refreshNow: vi.fn(async () => {}), getState: () => state };
}
function show(snapshot: Snapshot, client = stubClient(snapshot)) {
  const models = modelsForEnv(snapshot.provider.models, "Local"), onPick = vi.fn();
  render(<FavoriteModelsProvider client={client as unknown as PhoneClient} snapshot={snapshot}>
    <ModelPicker snapshot={snapshot} models={models} selected={models[0]!} none="Not selected" disabled={false} onPick={onPick} />
  </FavoriteModelsProvider>);
  return { client, onPick };
}
async function open() {
  await userEvent.click(screen.getByRole("button", { name: /^Model / }));
  return within(screen.getByRole("dialog", { name: "Choose a model" }));
}
const groups = () => within(screen.getByRole("dialog", { name: "Choose a model" })).getAllByRole("list").map((list) => [document.getElementById(list.getAttribute("aria-labelledby") ?? "")?.textContent,
  within(list).getAllByRole("button", { name: /^(?!Star )/ }).map((button) => button.textContent)]);

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.open = false; };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("the Starred group", () => {
  const snapshot = fixtureSnapshot(), models = modelsForEnv(snapshot.provider.models, "Local");
  it("holds the starred models in the list's order and is null when none of them is starred", () => {
    expect(starredGroup(models, ["kupo", "fixture-desk-small", "generated-gone"])).toMatchObject({ id: "starred", name: "Starred", models: [{ id: "fixture-desk-small" }, { id: "kupo" }] });
    expect(starredGroup(models, [])).toBeNull();
    expect(starredGroup(models, ["generated-gone"])).toBeNull();
  });
  it("goes in front of the providers, which stay complete", () => {
    const starred = starredGroup(models, ["fixture-desk-small"])!;
    expect(modelGroups(snapshot, models, [starred]).map((group) => [group.name, group.models.map((model) => model.id)])).toEqual([
      ["Starred", ["fixture-desk-small"]], ["Fixture Cloud", ["fixture-model", "fixture-small"]], ["Fixture Desk", ["fixture-local", "fixture-desk-small"]], ["Moguri", ["kupo"]]]);
  });
});

describe("stars in the model picker", () => {
  it("has no Starred group and an unpressed star on every model while nothing is starred", async () => {
    show(fixtureSnapshot());
    const picker = await open();
    expect(groups().map(([name]) => name)).toEqual(["Fixture Cloud", "Fixture Desk", "Moguri"]);
    const stars = picker.getAllByRole("button", { name: /^Star / });
    expect(stars).toHaveLength(5);
    expect(stars.every((star) => star.getAttribute("aria-pressed") === "false")).toBe(true);
  });
  it("lists a starred model under Starred and under its provider, and the same model from the other provider stays unstarred", async () => {
    const { onPick } = show(starredSnapshot(["fixture-desk-small"]));
    const picker = await open();
    expect(groups()).toEqual([["Starred", ["Fixture Small"]], ["Fixture Cloud", ["Fixture Model", "Fixture Small"]], ["Fixture Desk", ["Fixture Local Only", "Fixture Small"]], ["Moguri", ["Kupo"]]]);
    const pressed = (list: string) => within(picker.getByRole("list", { name: list })).getAllByRole("button", { name: "Star Fixture Small" }).map((star) => star.getAttribute("aria-pressed"));
    expect([pressed("Starred"), pressed("Fixture Cloud"), pressed("Fixture Desk")]).toEqual([["true"], ["false"], ["true"]]);
    await userEvent.click(within(picker.getByRole("list", { name: "Starred" })).getByRole("button", { name: "Fixture Small" }));
    expect(onPick).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "fixture-desk-small" }));
  });
  it("stars and unstars one offering with the settings revision, without picking it", async () => {
    const snapshot = starredSnapshot(["fixture-desk-small"]), { client, onPick } = show(snapshot);
    const picker = await open();
    await userEvent.click(within(picker.getByRole("list", { name: "Fixture Cloud" })).getByRole("button", { name: "Star Fixture Small" }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "models.favorite.set", modelId: "fixture-small", favorite: true, expectedRevision: snapshot.settings.revision });
    await userEvent.click(within(picker.getByRole("list", { name: "Starred" })).getByRole("button", { name: "Star Fixture Small" }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "models.favorite.set", modelId: "fixture-desk-small", favorite: false, expectedRevision: snapshot.settings.revision });
    expect(onPick).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Choose a model" })).toBeTruthy();
  });
  it("keeps the Starred group while searching and drops it when nothing in it matches", async () => {
    show(starredSnapshot(["fixture-local"]));
    const picker = await open();
    await userEvent.type(picker.getByRole("searchbox", { name: "Search models" }), "local only");
    expect(groups()).toEqual([["Starred", ["Fixture Local Only"]], ["Fixture Desk", ["Fixture Local Only"]]]);
    await userEvent.clear(picker.getByRole("searchbox", { name: "Search models" }));
    await userEvent.type(picker.getByRole("searchbox", { name: "Search models" }), "kupo");
    expect(groups()).toEqual([["Moguri", ["Kupo"]]]);
  });
  it("sends the star again once when another setting changed first, and shows any other refusal", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const snapshot = fixtureSnapshot(), client = stubClient(snapshot);
    client.command.mockRejectedValueOnce(new ClientError("revision_conflict", "Another client changed this first."));
    client.refreshNow.mockImplementation(async () => { client.state.snapshot = { ...snapshot, settings: { ...snapshot.settings, revision: 7 } }; });
    show(snapshot, client);
    const picker = await open();
    await userEvent.click(picker.getByRole("button", { name: "Star Kupo" }));
    expect(client.command.mock.calls.map(([command]) => command)).toEqual([{ type: "models.favorite.set", modelId: "kupo", favorite: true, expectedRevision: 1 }, { type: "models.favorite.set", modelId: "kupo", favorite: true, expectedRevision: 7 }]);
    expect(picker.queryByRole("alert")).toBeNull();
    client.command.mockRejectedValueOnce(new ClientError("model_favorite_limit", "A profile keeps up to 256 starred models. Unstar one first."));
    await userEvent.click(picker.getByRole("button", { name: "Star Kupo" }));
    expect(picker.getByRole("alert").textContent).toBe("A profile keeps up to 256 starred models. Unstar one first.");
  });
  it("shows no stars where nothing provides them", async () => {
    const snapshot = fixtureSnapshot(), models = modelsForEnv(snapshot.provider.models, "Local");
    render(<ModelPicker snapshot={snapshot} models={models} selected={null} none="Not selected" disabled={false} onPick={() => {}} />);
    expect((await open()).queryByRole("button", { name: /^Star / })).toBeNull();
  });
});

describe("Ultracode", () => {
  const agent = claudeAgentModelInfo("sonnet");
  const withAgent = (): Snapshot => { const snapshot = fixtureSnapshot(); snapshot.provider.models.push(agent); return snapshot; };
  const base: Controls = { env: "Local", modelId: agent.id, autonomy: "Manual", budget: { kind: "unlimited" } };
  const sheet = (snapshot: Snapshot, controls: Controls, locked: string | null = null) => {
    const onChange = vi.fn();
    render(<OptionsSheet snapshot={snapshot} controls={controls} routing={null} kupoNote={null} busy={false} error={null} locked={locked} onChange={onChange} onClose={() => {}} />);
    return onChange;
  };
  it("is offered only for a model that accepts it, and sent with the whole controls", async () => {
    const onChange = sheet(withAgent(), base);
    const box = screen.getByRole("checkbox", { name: "Ultracode" }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(screen.getByText(/uses more of your plan, so a usage limit is reached sooner/)).toBeTruthy();
    await userEvent.click(box);
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...base, ultracode: true });
    cleanup();
    sheet(withAgent(), { ...base, modelId: "fixture-model" });
    expect(screen.queryByRole("checkbox", { name: "Ultracode" })).toBeNull();
  });
  it("is turned off outright, and cannot be changed while the session works", async () => {
    const onChange = sheet(withAgent(), { ...base, ultracode: true });
    await userEvent.click(screen.getByRole("checkbox", { name: "Ultracode" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...base, ultracode: false });
    cleanup();
    sheet(withAgent(), { ...base, ultracode: true }, "The session is working.");
    expect((screen.getByRole("checkbox", { name: "Ultracode" }) as HTMLInputElement).disabled).toBe(true);
  });
  it("shows in the options line, leaves with a model that lacks it, and goes into a new session's overrides with its model", () => {
    const snapshot = withAgent(), on = withUltracode(base, true);
    expect(optionRows(snapshot, on)).toContainEqual(["Ultracode", "On"]);
    expect(optionRows(snapshot, base).some(([name]) => name === "Ultracode")).toBe(false);
    expect(withModel(on, snapshot.provider.models[0]!).ultracode).toBeUndefined();
    expect(withModel(on, agent).ultracode).toBe(true);
    expect(overridesFor({ ...base, modelId: "fixture-model" }, on)).toEqual({ modelId: agent.id, modelOptions: {}, ultracode: true });
    expect(overridesFor(base, on)).toEqual({ modelId: agent.id, modelOptions: {}, ultracode: true });
    expect(overridesFor(on, on)).toBeUndefined();
  });
  it("is kept in the defaults saved on the phone, and used only with a model that accepts it", () => {
    const snapshot = withAgent(), general: Controls = { env: "Local", modelId: "fixture-model", autonomy: "Manual", budget: { kind: "unlimited" } };
    expect(savedFrom(withUltracode(base, true))).toMatchObject({ modelId: agent.id, ultracode: true });
    expect(savedControls(snapshot, general, savedFrom(withUltracode(base, true))).controls).toMatchObject({ modelId: agent.id, ultracode: true });
    expect(savedControls(snapshot, general, { ...savedFrom(general), ultracode: true }).controls.ultracode).toBeUndefined();
  });
});
