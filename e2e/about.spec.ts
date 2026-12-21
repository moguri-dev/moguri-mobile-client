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
  await page.getByRole("button", { name: "About" }).click();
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
  await expect(fact("Computer's Moguri")).toContainText("unknown");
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

test.describe("in the Android shell", () => {
  test.use({ userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36 MoguriAndroid/1.4.2-fixture" });
  test("shows the Android app's version from its user agent", async ({ page }) => {
    const { fact } = await openAbout(page);
    await expect(fact("Android app")).toHaveText("1.4.2-fixture");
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
