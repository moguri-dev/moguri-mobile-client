import { expect, test, type Page } from "@playwright/test";
import { PROTOCOL_VERSION, SDK_BUILD } from "@moguri-dev/sdk";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { startFakeGateway, type FakeGateway } from "../scripts/fake-gateway/server.ts";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
let gateway: FakeGateway;
test.beforeEach(async () => { gateway = await startFakeGateway({ pairingCode: "ABCD-1234", staticDir: fileURLToPath(new URL("../dist", import.meta.url)) }); });
test.afterEach(async () => { await gateway.close(); });

async function openAbout(page: Page) {
  await page.goto(`${gateway.origin}/#pair=abcd-1234`);
  await page.getByRole("button", { name: "Pair" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "About" })).toBeVisible();
  const versions = page.getByRole("region", { name: "Versions" });
  return { versions, fact: (name: string) => versions.getByText(name, { exact: true }).locator("xpath=following-sibling::dd") };
}
async function shot(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits the screen`).toBe(true);
  if (process.env.MOGURI_SHOTS) await page.screenshot({ path: `${process.env.MOGURI_SHOTS}/${test.info().project.name}-${name}.png`, fullPage: true });
}

test("shows which versions are in play and copies them for a bug report", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: gateway.origin });
  const { versions, fact } = await openAbout(page), host = new URL(gateway.origin).host;
  await expect(fact("Phone app")).toHaveText(version);
  await expect(fact("Moguri SDK")).toContainText(SDK_BUILD.version);
  await expect(fact("Protocol")).toHaveText(String(PROTOCOL_VERSION));
  await expect(fact("Computer")).toHaveText("127.0.0.1");
  await expect(fact("Address")).toHaveText(host);
  await expect(fact("Computer's protocol")).toHaveText(String(PROTOCOL_VERSION));
  await expect(fact("Computer's Moguri app")).toHaveText("0.36.0");
  await expect(fact("Computer's Moguri SDK")).toHaveText("0.36.0");
  await expect(fact("Connection")).toHaveText("Connected");
  await expect(versions.getByText("Android app")).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveCount(0);
  await shot(page, "about");
  await page.getByRole("button", { name: "Copy details" }).click();
  await expect(page.getByRole("button", { name: "Copy details: copied" })).toHaveText("Copied");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.split("\n").slice(0, 3)).toEqual([`Phone app: ${version}`, `Moguri SDK: ${await fact("Moguri SDK").textContent()}`, `Protocol: ${PROTOCOL_VERSION}`]);
  expect(copied).toContain(`Computer: 127.0.0.1\nAddress: ${host}\nComputer's protocol: ${PROTOCOL_VERSION}\n`);
  expect(copied.split("\n")).toHaveLength(await versions.locator("dt").count());
  await page.getByRole("button", { name: "Back to list" }).click();
  await expect(page.getByRole("tab", { name: /Inbox/ })).toBeVisible();
});

test("says so when the computer runs the service without the desktop app, or is too old to say", async ({ page }) => {
  gateway.reportVersions({ sdk: "0.36.1", app: null });
  const { versions, fact } = await openAbout(page);
  await expect(fact("Computer's Moguri app")).toHaveText("not the desktop app (the service runs on its own)");
  await expect(fact("Computer's Moguri SDK")).toHaveText("0.36.1");
  gateway.reportVersions(null);
  await page.reload();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(fact("Computer's Moguri")).toHaveText("unknown (this Moguri is too old to report it)");
  await expect(versions.getByText("Computer's Moguri SDK")).toHaveCount(0);
});

test.describe("in the Android shell", () => {
  test.use({ userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36 MoguriAndroid/1.4.2-fixture" });
  const released = "notificationsEnabled: () => true, enableNotifications() {}, disableNotifications() {}";
  test("shows the Android app's version from its user agent", async ({ page }) => {
    await page.addInitScript(`window.MoguriAndroid = { ${released} }`);
    const { versions, fact } = await openAbout(page);
    await expect(fact("Android app")).toHaveText("1.4.2-fixture");
    await expect(versions.getByText("WebView", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "About the Android app" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Notifications on" })).toBeVisible();
    await expect(page.getByText(/Notifications arrive/)).toHaveCount(0);
    await page.getByRole("button", { name: "Back to list" }).click();
    await expect(page.getByRole("tab", { name: /Inbox/ })).toBeVisible();
  });
  test("uses what a newer shell says about itself, tells it the protocol once and opens its About", async ({ page }) => {
    await page.addInitScript(`window.shellCalls = []; window.MoguriAndroid = { ${released},
      appInfo: () => JSON.stringify({ versionName: "1.5.0-fixture", versionCode: 1005000, buildType: "debug", packageName: "dev.moguri.android.fixture", androidRelease: "17", sdkInt: 37, webView: null, backgroundCheckMinutes: 10 }),
      reportProtocolVersion: (version) => window.shellCalls.push("protocol " + version), openAbout: () => window.shellCalls.push("about") }`);
    const { fact } = await openAbout(page);
    await expect(fact("Android app")).toHaveText("1.5.0-fixture (build 1005000, debug)");
    await expect(fact("Android package")).toHaveText("dev.moguri.android.fixture");
    await expect(fact("Android")).toHaveText("17 (API 37)");
    await expect(fact("WebView")).toHaveText("unknown");
    await expect(fact("Notification checks")).toHaveText("at once while the app is open, about every 10 minutes otherwise");
    await shot(page, "about-android");
    const android = page.getByRole("button", { name: "About the Android app" });
    expect((await android.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await android.click();
    expect(await page.evaluate(() => (window as unknown as { shellCalls: string[] }).shellCalls)).toEqual([`protocol ${PROTOCOL_VERSION}`, "about"]);
    await expect(page.getByText("Notifications arrive at once while this app is open, and within about 10 minutes otherwise (later while the phone is idle).")).toBeVisible();
    await shot(page, "android-notification-hint");
  });
});

for (const { offset, older, update } of [
  { offset: 1, older: "this app is the older one", update: "Reload it to get the copy your computer serves." },
  { offset: -1, older: "your computer is the older one", update: "Update Moguri on your computer and restart it." },
]) {
  test(`says what to update when the computer speaks protocol ${offset > 0 ? "newer" : "older"} than the app`, async ({ page }) => {
    const { fact } = await openAbout(page);
    gateway.speakProtocol(PROTOCOL_VERSION + offset);
    const notice = page.getByRole("main").getByRole("status");
    await expect(notice).toContainText(`This app speaks protocol ${PROTOCOL_VERSION} and Moguri on your computer speaks ${PROTOCOL_VERSION + offset}, so ${older}.`);
    await expect(notice).toContainText(update);
    await expect(fact("Computer's protocol")).toHaveText(String(PROTOCOL_VERSION + offset));
    await expect(fact("Protocol")).toHaveText(String(PROTOCOL_VERSION));
    await shot(page, `about-protocol-${offset > 0 ? "newer" : "older"}`);
  });
}
