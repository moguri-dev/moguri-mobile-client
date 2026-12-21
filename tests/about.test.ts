import { PROTOCOL_VERSION, SDK_BUILD } from "@moguri-dev/sdk";
import { afterEach, describe, expect, it } from "vitest";
import type { LinkState } from "../src/gateway/client.ts";
import { androidAppVersion } from "../src/gateway/computer.ts";
import { aboutFacts, aboutText, protocolAdvice, type AboutInput } from "../src/ui/about.ts";

const link: LinkState = { attempting: false, retrying: false, snapshotAt: null, computerProtocol: null };
const input = (change: Partial<AboutInput> = {}): AboutInput => ({
  computer: "fixture-laptop", address: "https://fixture-laptop.example.ts.net", android: null, status: "connected", error: null, link, userAgent: "FixtureBrowser/1.0", ...change,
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
  it("shows the computer's protocol once a snapshot said it", () => {
    expect(facts({ link: { ...link, computerProtocol: 135, snapshotAt: Date.UTC(2026, 0, 2, 3, 4) } })).toMatchObject({
      "Computer's protocol": "135", "Last update": new Date(Date.UTC(2026, 0, 2, 3, 4)).toLocaleString(),
    });
  });
  it("names the Android app only inside the shell", () => {
    expect(aboutFacts(input()).map(([name]) => name)).not.toContain("Android app");
    expect(facts({ android: "1.4.2-fixture" })["Android app"]).toBe("1.4.2-fixture");
  });
  it("tells connecting from offline, with the reason", () => {
    expect(facts({ status: "connecting" }).Connection).toBe("Connecting");
    expect(facts({ status: "disconnected", link: { ...link, attempting: true } }).Connection).toBe("Connecting");
    expect(facts({ status: "disconnected", error: "Your computer took too long to answer." }).Connection).toBe("Offline: Your computer took too long to answer.");
    expect(facts({ status: "disconnected" }).Connection).toBe("Offline");
  });
  it("copies the same lines as text", () => {
    const lines = aboutText(aboutFacts(input({ android: "1.4.2-fixture" }))).split("\n");
    expect(lines).toHaveLength(aboutFacts(input({ android: "1.4.2-fixture" })).length);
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

describe("the Android shell's version", () => {
  afterEach(() => { delete window.MoguriAndroid; });
  const chrome = "Mozilla/5.0 (Linux; Android 16; Fixture Phone) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
  it("comes from the user agent", () => {
    expect(androidAppVersion(`${chrome} MoguriAndroid/1.4.2`)).toBe("1.4.2");
    expect(androidAppVersion(`${chrome} MoguriAndroid/2.0.0-beta.1 Extra/3`)).toBe("2.0.0-beta.1");
  });
  it("is absent in a plain browser, even one whose name only ends alike", () => {
    expect(androidAppVersion(chrome)).toBeNull();
    expect(androidAppVersion(`${chrome} NotMoguriAndroid/9.9.9`)).toBeNull();
  });
  it("is unknown in a shell that does not say", () => {
    window.MoguriAndroid = { notificationsEnabled: () => false, enableNotifications: () => {}, disableNotifications: () => {} };
    expect(androidAppVersion(chrome)).toBe("unknown");
  });
});
