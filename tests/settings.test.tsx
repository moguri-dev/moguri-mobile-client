import { PROTOCOL_VERSION } from "@moguri-dev/sdk";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../scripts/fake-gateway/fixtures.ts";
import type { LinkState, PhoneClient } from "../src/gateway/client.ts";
import { loadSessionDefaults, saveSessionDefaults } from "../src/ui/session-defaults.ts";
import { Settings } from "../src/ui/Settings.tsx";

const ORIGIN = "https://generated-laptop.example.ts.net";
const credential = { deviceId: "device-generated", token: "t".repeat(32), profileId: "generated-profile", deviceName: "Generated phone", pairedAt: "2026-01-02T03:04:05.000Z" };
const link: LinkState = { attempting: false, retrying: false, retryAt: null, computerProtocol: PROTOCOL_VERSION, snapshotAt: null };

function show(snapshot: ReturnType<typeof fixtureSnapshot> | null = fixtureSnapshot()) {
  const client = { disconnect: vi.fn() }, onBack = vi.fn(), onForget = vi.fn();
  render(<Settings client={client as unknown as PhoneClient} origin={ORIGIN} credential={credential} status={snapshot ? "connected" : "disconnected"} error={null} link={link} snapshot={snapshot} onBack={onBack} onForget={onForget} />);
  return { client, onBack, onForget, section: (name: string) => within(screen.getByRole("region", { name })) };
}

// jsdom has no modal dialogs; the options sheet only needs to open and close.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.open = false; };
});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks(); delete window.MoguriAndroid; });

describe("Settings", () => {
  it("shows the computer, notifications, new sessions, accounts and About, in that order", async () => {
    const { section, onBack } = show();
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["Computer", "Notifications", "New sessions", "Accounts", "About"]);
    expect(section("Computer").getByText(location.hostname)).toBeTruthy();
    expect(section("Computer").queryByRole("button", { name: "Switch computer" })).toBeNull();
    expect(await section("Notifications").findByText("This browser cannot show notifications. On iPhone, add Moguri to your Home Screen first.")).toBeTruthy();
    expect(within(section("About").getByRole("region", { name: "Versions" })).getByText("Phone app")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Back to list" }));
    expect(onBack).toHaveBeenCalledOnce();
  });
  it("switches computer in a shell that holds several", async () => {
    const openComputers = vi.fn();
    window.MoguriAndroid = { notificationsEnabled: () => false, enableNotifications: () => {}, disableNotifications: () => {}, computerName: () => "Generated desk", openComputers };
    const { section } = show();
    expect(section("Computer").getByText("Generated desk")).toBeTruthy();
    await userEvent.click(section("Computer").getByRole("button", { name: "Switch computer" }));
    expect(openComputers).toHaveBeenCalledOnce();
    expect(await section("Notifications").findByRole("button", { name: "Turn on notifications" })).toBeTruthy();
  });
  it("opens without a snapshot and says that new sessions need the computer", () => {
    const { section } = show(null);
    expect(section("New sessions").getByText("This needs your computer. It shows here once your computer answers.")).toBeTruthy();
    expect(section("New sessions").queryByRole("radio")).toBeNull();
    expect(section("Computer").getByRole("button", { name: "Unpair" })).toBeTruthy();
    expect(section("About").getByRole("button", { name: "Copy details" })).toBeTruthy();
  });
  it("follows the computer until Custom is chosen, then keeps the choice on this phone", async () => {
    const { section } = show(), sessions = section("New sessions");
    expect(sessions.getByRole<HTMLInputElement>("radio", { name: "Same as on your computer" }).checked).toBe(true);
    expect(within(sessions.getByRole("group", { name: "Defaults on your computer" })).getByText("Fixture Model")).toBeTruthy();
    expect(sessions.queryByRole("button", { name: "Change session options" })).toBeNull();

    await userEvent.click(sessions.getByRole("radio", { name: "Custom" }));
    expect(loadSessionDefaults(ORIGIN, credential.deviceId)).toMatchObject({ env: "Local", modelId: "fixture-model" });
    await userEvent.click(sessions.getByRole("button", { name: "Change session options" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Session options" })).getByRole("button", { name: "Model Fixture Model" }));
    await userEvent.click(within(within(screen.getByRole("dialog", { name: "Choose a model" })).getByRole("list", { name: "Fixture Cloud" })).getByRole("button", { name: "Fixture Small" }));
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(within(sessions.getByRole("group", { name: "Your defaults on this phone" })).getByText("Fixture Small")).toBeTruthy();
    expect(loadSessionDefaults(ORIGIN, credential.deviceId)).toMatchObject({ modelId: "fixture-small" });

    cleanup();
    const again = show().section("New sessions");
    expect(again.getByRole<HTMLInputElement>("radio", { name: "Custom" }).checked).toBe(true);
    expect(within(again.getByRole("group", { name: "Your defaults on this phone" })).getByText("Fixture Small")).toBeTruthy();
    await userEvent.click(again.getByRole("radio", { name: "Same as on your computer" }));
    expect(loadSessionDefaults(ORIGIN, credential.deviceId)).toBeNull();
    expect(within(again.getByRole("group", { name: "Defaults on your computer" })).getByText("Fixture Model")).toBeTruthy();
  });
  it("says so when the saved model is gone and shows the computer's default instead", () => {
    saveSessionDefaults(ORIGIN, credential.deviceId, { env: "Local", modelId: "fixture-retired", budget: { kind: "unlimited" } });
    const sessions = show().section("New sessions");
    expect(sessions.getByRole("status").textContent).toBe("The model you saved for new sessions is not offered by your computer right now. They use your computer's default model.");
    expect(within(sessions.getByRole("group", { name: "Your defaults on this phone" })).getByText("Fixture Model")).toBeTruthy();
  });
  it("asks before it unpairs, and does nothing when the answer is no", async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 204 })), asked = vi.fn(() => false);
    vi.stubGlobal("fetch", fetcher);
    vi.stubGlobal("confirm", asked);
    const { client, onForget, section } = show();
    await userEvent.click(section("Computer").getByRole("button", { name: "Unpair" }));
    expect(asked).toHaveBeenCalledWith(`Unpair this phone from ${location.hostname}? You will need a new pairing code to reconnect.`);
    expect(client.disconnect).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    expect(onForget).not.toHaveBeenCalled();

    asked.mockReturnValue(true);
    await userEvent.click(section("Computer").getByRole("button", { name: "Unpair" }));
    await vi.waitFor(() => expect(onForget).toHaveBeenCalledWith("This phone was unpaired."));
    expect(client.disconnect).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
