import { PROTOCOL_VERSION, SDK_BUILD } from "@moguri-dev/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LinkState } from "../src/gateway/client.ts";
import { androidAbout, androidApp, reportProtocolVersion } from "../src/gateway/computer.ts";
import type { AndroidBridge } from "../src/gateway/push.ts";
import { aboutFacts, aboutText, computerMoguri, protocolAdvice, type AboutInput } from "../src/ui/about.ts";

const link: LinkState = { attempting: false, retrying: false, retryAt: null, snapshotAt: null, computerProtocol: null };
const input = (change: Partial<AboutInput> = {}): AboutInput => ({
  computer: "fixture-laptop", address: "https://fixture-laptop.example.ts.net", android: null, status: "connected", error: null, link, userAgent: "FixtureBrowser/1.0", hostVersions: null, ...change,
});
const facts = (change?: Partial<AboutInput>) => Object.fromEntries(aboutFacts(input(change)));

describe("About", () => {
  it("lists this app's versions and admits what the computer does not report", () => {
    expect(facts()).toMatchObject({
      "Moguri SDK": expect.stringContaining(SDK_BUILD.version), Protocol: String(PROTOCOL_VERSION), Computer: "fixture-laptop",
      Address: "https://fixture-laptop.example.ts.net", "Computer's protocol": "unknown", "Computer's Moguri": expect.stringMatching(/^unknown/),
      Connection: "Connected", "Last update": "none yet", Browser: "FixtureBrowser/1.0",
    });
    expect(facts()["Phone app"]).toBeTruthy();
  });
  it("says which Moguri the computer runs once a snapshot told it, and why it does not know otherwise", () => {
    expect(facts({ hostVersions: { sdk: "0.36.0", app: "0.36.1" } })).toMatchObject({ "Computer's Moguri app": "0.36.1", "Computer's Moguri SDK": "0.36.0" });
    expect(facts({ hostVersions: { sdk: "0.36.0", app: null } })).toMatchObject({ "Computer's Moguri app": expect.stringMatching(/^not the desktop app/), "Computer's Moguri SDK": "0.36.0" });
    expect(facts({ hostVersions: undefined })["Computer's Moguri"]).toMatch(/too old to report it/);
    expect(computerMoguri(null)).toEqual([["Computer's Moguri", "unknown (nothing was read from your computer yet)"]]);
    expect(computerMoguri(undefined)).toEqual([["Computer's Moguri", "unknown (this Moguri is too old to report it)"]]);
  });
  it("shows the computer's protocol once a snapshot said it", () => {
    expect(facts({ link: { ...link, computerProtocol: 135, snapshotAt: Date.UTC(2026, 0, 2, 3, 4) } })).toMatchObject({
      "Computer's protocol": "135", "Last update": new Date(Date.UTC(2026, 0, 2, 3, 4)).toLocaleString(),
    });
  });
  it("names the Android app only inside the shell", () => {
    expect(aboutFacts(input()).map(([name]) => name)).not.toContain("Android app");
    const rows = aboutFacts(input({ android: { version: "1.4.2-fixture", details: null } })).map(([name]) => name);
    expect(facts({ android: { version: "1.4.2-fixture", details: null } })["Android app"]).toBe("1.4.2-fixture");
    expect(rows.filter((name) => /Android|WebView|Notification/.test(name))).toEqual(["Android app"]);
  });
  it("tells connecting from offline, with the reason", () => {
    expect(facts({ status: "connecting" }).Connection).toBe("Connecting");
    expect(facts({ status: "disconnected", link: { ...link, attempting: true } }).Connection).toBe("Connecting");
    expect(facts({ status: "disconnected", error: "Your computer took too long to answer." }).Connection).toBe("Offline: Your computer took too long to answer.");
    expect(facts({ status: "disconnected" }).Connection).toBe("Offline");
  });
  it("copies the same lines as text", () => {
    const lines = aboutText(aboutFacts(input({ android: { version: "1.4.2-fixture", details: null } }))).split("\n");
    expect(lines).toHaveLength(aboutFacts(input({ android: { version: "1.4.2-fixture", details: null } })).length);
    expect(lines).toContain("Android app: 1.4.2-fixture");
    expect(lines).toContain(`Protocol: ${PROTOCOL_VERSION}`);
  });
});

describe("protocol advice", () => {
  it("stays quiet while the computer's version is unknown or the same", () => {
    expect(protocolAdvice(null)).toBeNull();
    expect(protocolAdvice(PROTOCOL_VERSION)).toBeNull();
  });
  it("says which side is older and what to update", () => {
    expect(protocolAdvice(137, 136)).toMatch(/speaks protocol 136 .* speaks 137, so this app is the older one\. Reload it/);
    expect(protocolAdvice(135, 136)).toMatch(/speaks protocol 136 .* speaks 135, so your computer is the older one\. Update Moguri on your computer/);
  });
});

describe("the Android shell", () => {
  afterEach(() => { delete window.MoguriAndroid; vi.restoreAllMocks(); });
  const chrome = "Mozilla/5.0 (Linux; Android 16; Fixture Phone) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
  const released: AndroidBridge = { notificationsEnabled: () => false, enableNotifications: () => {}, disableNotifications: () => {} };
  const described = { versionName: "1.5.0", versionCode: 1_005_000, buildType: "release", packageName: "dev.moguri.android", androidRelease: "17", sdkInt: 37, webView: "com.example.webview 140.0.1.2", backgroundCheckMinutes: 10, fileChooser: false };
  const details = { versionCode: 1_005_000, buildType: "release", packageName: "dev.moguri.android", androidRelease: "17", sdkInt: 37, webView: "com.example.webview 140.0.1.2", backgroundCheckMinutes: 10, fileChooser: false };

  it("takes its version from the user agent when the shell does not describe itself", () => {
    expect(androidApp(`${chrome} MoguriAndroid/1.4.2`)).toEqual({ version: "1.4.2", details: null });
    expect(androidApp(`${chrome} MoguriAndroid/2.0.0-beta.1 Extra/3`)?.version).toBe("2.0.0-beta.1");
  });
  it("is absent in a plain browser, even one whose name only ends alike", () => {
    expect(androidApp(chrome)).toBeNull();
    expect(androidApp(`${chrome} NotMoguriAndroid/9.9.9`)).toBeNull();
  });
  it("is unknown in a shell that says nothing", () => {
    window.MoguriAndroid = released;
    expect(androidApp(chrome)).toEqual({ version: "unknown", details: null });
  });
  it("prefers what the shell says about itself", () => {
    window.MoguriAndroid = { ...released, appInfo: () => JSON.stringify(described) };
    expect(androidApp(`${chrome} MoguriAndroid/1.4.2`)).toEqual({ version: "1.5.0", details });
  });
  it("keeps what it can read and marks the rest unknown", () => {
    window.MoguriAndroid = { ...released, appInfo: () => JSON.stringify({ versionName: 15, versionCode: "many", webView: null, backgroundCheckMinutes: 0, sdkInt: 37 }) };
    expect(androidApp(`${chrome} MoguriAndroid/1.4.2`)).toEqual({
      version: "1.4.2", details: { versionCode: null, buildType: null, packageName: null, androidRelease: null, sdkInt: 37, webView: null, backgroundCheckMinutes: null, fileChooser: false },
    });
  });
  it.each([["text that is not JSON", () => "not json"], ["JSON that is no object", () => "[1]"], ["a failure", () => { throw new Error("bridge gone"); }]])(
    "falls back to the user agent and logs it when the shell answers with %s", (_, appInfo) => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      window.MoguriAndroid = { ...released, appInfo };
      expect(androidApp(`${chrome} MoguriAndroid/1.4.2`)).toEqual({ version: "1.4.2", details: null });
      expect(logged).toHaveBeenCalledOnce();
    });
  it("lists what a describing shell says, in About and in the copied text", () => {
    const rows = facts({ android: { version: "1.5.0", details } });
    expect(rows).toMatchObject({
      "Android app": "1.5.0 (build 1005000, release)", "Android package": "dev.moguri.android", Android: "17 (API 37)", WebView: "com.example.webview 140.0.1.2",
      "Notification checks": "at once while the app is open, about every 10 minutes otherwise", "File picker": expect.stringMatching(/^not in this version/),
    });
    expect(facts({ android: { version: "1.6.0", details: { ...details, fileChooser: true } } })["File picker"]).toBe("yes");
    expect(facts({ android: { version: "1.5.0", details: { ...details, versionCode: null, buildType: null, sdkInt: null, webView: null, backgroundCheckMinutes: null } } })).toMatchObject({
      "Android app": "1.5.0", Android: "17", WebView: "unknown", "Notification checks": "unknown",
    });
  });
  it("tells the shell this page's protocol version only when it asks for it", () => {
    window.MoguriAndroid = released;
    expect(() => reportProtocolVersion()).not.toThrow();
    const told = vi.fn();
    window.MoguriAndroid = { ...released, reportProtocolVersion: told };
    reportProtocolVersion();
    expect(told.mock.calls).toEqual([[PROTOCOL_VERSION]]);
  });
  it("survives a shell that refuses the protocol version", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    window.MoguriAndroid = { ...released, reportProtocolVersion: () => { throw new Error("out of range"); } };
    expect(() => reportProtocolVersion()).not.toThrow();
    expect(logged).toHaveBeenCalledOnce();
  });
  it("opens the shell's own About only where there is one", () => {
    window.MoguriAndroid = released;
    expect(androidAbout()).toBeNull();
    const openAbout = vi.fn();
    window.MoguriAndroid = { ...released, openAbout };
    androidAbout()?.();
    expect(openAbout).toHaveBeenCalledOnce();
  });
});
