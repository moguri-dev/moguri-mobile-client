import { modelsForEnv, type ModelInfo } from "@moguri-dev/sdk";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../scripts/fake-gateway/fixtures.ts";
import { ModelPicker } from "../src/ui/ModelPicker.tsx";

const snapshot = fixtureSnapshot(), models = modelsForEnv(snapshot.provider.models, "Local");
const byId = (id: string): ModelInfo => models.find((model) => model.id === id)!;

function show(selected: ModelInfo | null = byId("fixture-model"), change: { disabled?: boolean; models?: ModelInfo[] } = {}) {
  const onPick = vi.fn();
  render(<ModelPicker snapshot={snapshot} models={change.models ?? models} selected={selected} none="Not selected" disabled={change.disabled ?? false} onPick={onPick} />);
  return onPick;
}
const opener = () => screen.getByRole("button", { name: /^Model / });
async function open() {
  await userEvent.click(opener());
  return within(screen.getByRole("dialog", { name: "Choose a model" }));
}
const listed = () => within(screen.getByRole("dialog", { name: "Choose a model" })).getAllByRole("list").map((list) => [document.getElementById(list.getAttribute("aria-labelledby") ?? "")?.textContent,
  within(list).getAllByRole("button").map((button) => button.textContent)]);

// jsdom has no modal dialogs; the sheet only needs to open and close.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.open = false; };
});
afterEach(cleanup);

describe("the model picker", () => {
  it("shows the current model on a button named for what it picks", () => {
    show();
    expect(opener().getAttribute("aria-haspopup")).toBe("dialog");
    expect(screen.getByRole("button", { name: "Model Fixture Model" })).toBe(opener());
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("says what the caller gives it when no model of the list is selected", () => {
    show(null);
    expect(screen.getByRole("button", { name: "Model Not selected" })).toBeTruthy();
  });
  it("cannot be opened while it is disabled or has nothing to offer", () => {
    show(byId("fixture-model"), { disabled: true });
    expect(opener()).toHaveProperty("disabled", true);
    cleanup();
    show(null, { models: [] });
    expect(opener()).toHaveProperty("disabled", true);
  });
  it("opens on the search field and lists the models under a heading per provider, in first-seen order", async () => {
    show();
    const sheet = await open(), search = sheet.getByRole("searchbox", { name: "Search models" });
    expect(document.activeElement).toBe(search);
    expect(sheet.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual(["Fixture Cloud", "Fixture Desk", "Moguri"]);
    expect(listed()).toEqual([["Fixture Cloud", ["Fixture Model", "Fixture Small"]], ["Fixture Desk", ["Fixture Local Only", "Fixture Small"]], ["Moguri", ["Kupo"]]]);
    expect(sheet.queryByRole("button", { name: "Clear search" })).toBeNull();
  });
  it("marks the current model and no other", async () => {
    show(byId("fixture-desk-small"));
    const sheet = await open();
    const marked = sheet.getAllByRole("button").filter((button) => button.getAttribute("aria-current") === "true");
    expect(marked).toHaveLength(1);
    expect(within(sheet.getByRole("list", { name: "Fixture Desk" })).getByRole("button", { name: "Fixture Small" })).toBe(marked[0]);
  });
  it("filters while typing, keeps the provider headings, drops empty groups and clears with one button", async () => {
    show();
    const sheet = await open(), search = sheet.getByRole("searchbox", { name: "Search models" });
    await userEvent.type(search, "small");
    expect(listed()).toEqual([["Fixture Cloud", ["Fixture Small"]], ["Fixture Desk", ["Fixture Small"]]]);
    await userEvent.clear(search);
    await userEvent.type(search, "desk");
    expect(listed()).toEqual([["Fixture Desk", ["Fixture Local Only", "Fixture Small"]]]);
    await userEvent.click(sheet.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveProperty("value", "");
    expect(document.activeElement).toBe(search);
    expect(sheet.getAllByRole("list")).toHaveLength(3);
  });
  it("says so when no model matches", async () => {
    show();
    const sheet = await open();
    await userEvent.type(sheet.getByRole("searchbox", { name: "Search models" }), "no such model");
    expect(sheet.getByRole("status").textContent).toBe("No models match.");
    expect(sheet.queryByRole("list")).toBeNull();
  });
  it("selects the tapped model and closes", async () => {
    const onPick = show();
    const sheet = await open();
    await userEvent.click(sheet.getByRole("button", { name: "Fixture Local Only" }));
    expect(onPick).toHaveBeenCalledExactlyOnceWith(byId("fixture-local"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("selects the same model under either provider by that provider's own ID", async () => {
    const onPick = show();
    await userEvent.click(within((await open()).getByRole("list", { name: "Fixture Desk" })).getByRole("button", { name: "Fixture Small" }));
    await userEvent.click(within((await open()).getByRole("list", { name: "Fixture Cloud" })).getByRole("button", { name: "Fixture Small" }));
    expect(onPick.mock.calls.map(([model]) => (model as ModelInfo).id)).toEqual(["fixture-desk-small", "fixture-small"]);
  });
  it("selects with the keyboard and closes without a choice", async () => {
    const onPick = show();
    const sheet = await open();
    await userEvent.type(sheet.getByRole("searchbox", { name: "Search models" }), "kupo");
    await userEvent.tab();
    expect(document.activeElement).toBe(sheet.getByRole("button", { name: "Clear search" }));
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    expect(onPick).toHaveBeenCalledExactlyOnceWith(byId("kupo"));
    await userEvent.click((await open()).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onPick).toHaveBeenCalledOnce();
  });
});
