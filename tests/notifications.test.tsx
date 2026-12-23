import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { PhoneClient } from "../src/gateway/client.ts";
import type { AndroidBridge } from "../src/gateway/push.ts";
import { Notifications } from "../src/ui/Notifications.tsx";

const credential = { deviceId: "device-fixture", token: "t".repeat(32), profileId: "fixture-profile", deviceName: "Fixture phone", pairedAt: "2026-01-02T03:04:05.000Z" };
const shell = (on: boolean, more: Partial<AndroidBridge> = {}): AndroidBridge => ({ notificationsEnabled: () => on, enableNotifications: () => {}, disableNotifications: () => {}, ...more });
const appInfo = (backgroundCheckMinutes?: number) => () => JSON.stringify({ versionName: "1.5.0", backgroundCheckMinutes });
async function show(bridge: AndroidBridge, button: string) {
  window.MoguriAndroid = bridge;
  // The Android path never asks the gateway while it only reads the switch.
  render(<Notifications client={{} as PhoneClient} origin="https://fixture-laptop.example.ts.net" credential={credential} />);
  await screen.findByRole("button", { name: button });
  return screen.queryByText(/Notifications arrive/)?.textContent ?? null;
}

afterEach(() => { cleanup(); delete window.MoguriAndroid; });

describe("the Android notification switch", () => {
  it("says how soon notifications arrive in a shell that checks in the background", async () => {
    expect(await show(shell(true, { appInfo: appInfo(10) }), "Notifications on"))
      .toBe("Notifications arrive at once while this app is open, and within about 10 minutes otherwise (later while the phone is idle).");
  });
  it("promises nothing while notifications are off", async () => {
    expect(await show(shell(false, { appInfo: appInfo(10) }), "Turn on notifications")).toBeNull();
  });
  it("keeps its wording in shells that do not say how often they check", async () => {
    expect(await show(shell(true), "Notifications on")).toBeNull();
    cleanup();
    expect(await show(shell(true, { appInfo: appInfo() }), "Notifications on")).toBeNull();
  });
});
