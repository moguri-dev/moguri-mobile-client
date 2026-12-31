import { expect, test, type Page } from "@playwright/test";
import { PROTOCOL_VERSION } from "@moguri-dev/sdk";
import { fileURLToPath } from "node:url";
import { startFakeGateway, type FakeGateway } from "../scripts/fake-gateway/server.ts";

let gateway: FakeGateway;
test.beforeEach(async ({ page }) => {
  gateway = await startFakeGateway({ pairingCode: "ABCD-1234", staticDir: fileURLToPath(new URL("../dist", import.meta.url)) });
  // No test waits out a real 45 second read: every deadline in the page passes after a moment instead.
  await page.addInitScript(() => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => timeout(Math.min(ms, 1500));
  });
});
test.afterEach(async () => { await gateway.close(); });

async function pair(page: Page) {
  await page.goto(`${gateway.origin}/#pair=abcd-1234`);
  await page.getByRole("button", { name: "Pair" }).click();
  await expect(page.getByRole("tab", { name: /Inbox/ })).toBeVisible();
}
const banner = (page: Page) => page.locator(".banner").getByRole("status");
const inbox = (page: Page) => page.getByRole("region", { name: "Inbox" }).getByRole("button", { name: /Run the fixture test suite/ });
/** The header, the navigation and a way on are there, and nothing runs off the side of the phone. */
async function expectFrame(page: Page, name: string, external: string[] = []) {
  await expect(page.getByRole("heading", { name: "Moguri", level: 1 })).toBeVisible();
  await expect(page.getByRole("tablist", { name: "Home" }).getByRole("tab")).toHaveText([/^\s*Inbox( \(\d+\))?$/, /^\s*Sessions$/, ...external]);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  for (const button of ["Try again", "Settings"]) expect((await page.getByRole("button", { name: button }).boundingBox())?.height, `${button} is a 44 px target`).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits the screen`).toBe(true);
  if (process.env.MOGURI_SHOTS) await page.screenshot({ path: `${process.env.MOGURI_SHOTS}/${test.info().project.name}-${name}.png` });
}
/** A phone that has never saved anything, or whose storage was cleared. */
const forget = async (page: Page) => {
  await page.addInitScript(() => { Object.defineProperty(window, "indexedDB", { value: undefined, configurable: true }); });
};
/** Hides and shows the page, as switching apps does. */
const background = (page: Page, state: "hidden" | "visible") => page.evaluate((next) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => next });
  document.dispatchEvent(new Event("visibilitychange"));
}, state);

for (const colorScheme of ["dark", "light"] as const) {
  test.describe(`${colorScheme} theme`, () => {
    test.use({ colorScheme });
    test("a cold start against a sleeping computer keeps the app's frame, says what is wrong and connects by itself once it wakes", async ({ page }) => {
      await pair(page);
      await forget(page);
      const wake = gateway.sleep();
      await page.reload();
      await expect(banner(page)).toContainText("Connecting to Moguri");
      await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
      await expect(banner(page)).toContainText("Offline. Your computer took too long to answer. Your phone reaches Moguri only while your computer is awake");
      await expect(banner(page)).toContainText("Trying again automatically.");
      await expectFrame(page, `asleep-${colorScheme}`);
      await expect(page.getByText("Your Inbox and sessions show here once your computer answers.")).toBeVisible();
      await expect(page.getByRole("button", { name: "New session" })).toBeDisabled();
      wake();
      await expect(inbox(page)).toBeVisible({ timeout: 15_000 });
      await expect(page.locator(".banner")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "New session" })).toBeEnabled();
    });
  });
}

test("after a restart, the last chats show while the computer is asleep, with their date and a countdown", async ({ page }) => {
  await pair(page);
  await expect(inbox(page)).toBeVisible();
  await background(page, "hidden");
  await background(page, "visible");
  const wake = gateway.sleep();
  await page.reload();
  await expect(inbox(page)).toBeVisible();
  await expect(banner(page)).toContainText(/What you see is from \w+.*\d.* and may be out of date\./);
  await expect(page.locator(".retry-in")).toHaveText(/Next try in \d+ s/);
  await expect(page.getByRole("button", { name: "New session" })).toBeDisabled();
  await expectFrame(page, "saved");
  await inbox(page).click();
  await expect(page.getByRole("button", { name: /Back/ })).toBeVisible();
  await expect(banner(page)).toContainText("What you see is from");
  if (process.env.MOGURI_SHOTS) await page.screenshot({ path: `${process.env.MOGURI_SHOTS}/${test.info().project.name}-saved-chat.png` });
  wake();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".banner")).toHaveCount(0, { timeout: 15_000 });
});

test("unpairing removes the chats saved on the phone", async ({ page }) => {
  const stored = () => page.evaluate(() => new Promise<number>((resolve, reject) => {
    const opening = indexedDB.open("moguri.phone.saved-state.v1", 1);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const count = opening.result.transaction("states").objectStore("states").count();
      count.onsuccess = () => { opening.result.close(); resolve(count.result); };
    };
  }));
  await pair(page);
  await expect(inbox(page)).toBeVisible();
  await background(page, "hidden");
  await expect.poll(stored).toBe(1);
  await background(page, "visible");
  page.on("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Unpair" }).click();
  await expect(page.getByRole("button", { name: "Pair" })).toBeVisible();
  await expect.poll(stored).toBe(0);
});

test("opens Settings and About while the computer is asleep", async ({ page }) => {
  await pair(page);
  await forget(page);
  gateway.sleep();
  await page.reload();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "New sessions" }).getByText("This needs your computer. It shows here once your computer answers.")).toBeVisible();
  expect((await page.getByRole("button", { name: "Unpair" }).boundingBox())?.height, "Unpair is a 44 px target").toBeGreaterThanOrEqual(44);
  await expect(page.getByRole("heading", { name: "About" })).toBeVisible();
  const versions = page.getByRole("region", { name: "Versions" });
  await expect(versions.getByText("Computer's protocol").locator("xpath=following-sibling::dd")).toHaveText("unknown");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await page.getByRole("button", { name: "Back to list" }).click();
  await expect(page.getByRole("heading", { name: "Moguri", level: 1 })).toBeVisible();
});

test("keeps trying while the gateway refuses this login, and connects once it is allowed", async ({ page }) => {
  await pair(page);
  gateway.denyIdentity(true);
  await page.reload();
  await expect(banner(page)).toContainText("Offline. This Tailscale user may not use Moguri's phone gateway.");
  await expectFrame(page, "refused");
  gateway.denyIdentity(false);
  await expect(inbox(page)).toBeVisible({ timeout: 15_000 });
});

test.describe("when only an update helps, nothing retries by itself", () => {
  test.beforeEach(async ({ page }) => {
    await pair(page);
    gateway.speakProtocol(PROTOCOL_VERSION + 1);
    await page.reload();
    await expect(banner(page)).toContainText(`This app speaks protocol ${PROTOCOL_VERSION} and Moguri on your computer speaks ${PROTOCOL_VERSION + 1}, so this app is the older one. Reload it`);
    await expect(banner(page)).not.toContainText("Trying again");
    await expect(page.getByRole("button", { name: "Reload app" })).toBeVisible();
    gateway.speakProtocol(PROTOCOL_VERSION);
    const reads = gateway.snapshotReads();
    await page.waitForTimeout(1500);
    expect(gateway.snapshotReads(), "no attempt without being asked").toBe(reads);
  });
  test("Try again connects", async ({ page }) => {
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(inbox(page)).toBeVisible();
  });
  test("coming back to the app connects at once", async ({ page }) => {
    await background(page, "hidden");
    await background(page, "visible");
    await expect(inbox(page)).toBeVisible();
  });
  test("the network coming back connects at once", async ({ page }) => {
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(inbox(page)).toBeVisible();
  });
});

test("keeps the last conversation on screen, marked as old, when the computer falls asleep, and catches up when it wakes", async ({ page }) => {
  await pair(page);
  await page.getByRole("tab", { name: "Sessions" }).click();
  await page.getByRole("button", { name: /Tidy the demo README/ }).click();
  const wake = gateway.sleep();
  await expect(banner(page)).toContainText(/Offline\. .* What you see is from \w+.*\d{1,2}[:.]\d{2}.* and may be out of date\./);
  await expect(page.getByLabel("Conversation").getByText("The README is tidier.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Back to list" })).toBeVisible();
  wake();
  await expect(page.locator(".banner")).toHaveCount(0, { timeout: 15_000 });
  await page.getByRole("textbox", { name: "Prompt" }).fill("Check the links too.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByLabel("Conversation").getByText("Check the links too.")).toBeVisible();
});

test("the Android shell can switch computers while this one does not answer", async ({ page }) => {
  await page.addInitScript(() => {
    const opened: string[] = [];
    Object.assign(window, { opened, MoguriAndroid: { notificationsEnabled: () => false, enableNotifications: () => {}, disableNotifications: () => {}, computerName: () => "Home", openComputers: () => opened.push("list") } });
  });
  await pair(page);
  gateway.sleep();
  await page.reload();
  await expect(banner(page)).toContainText("Offline.");
  await expectFrame(page, "asleep-android");
  await page.locator(".banner").getByRole("button", { name: "Switch computer" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("region", { name: "Computer" }).getByRole("button", { name: "Switch computer" }).click();
  expect(await page.evaluate(() => (window as unknown as { opened: string[] }).opened)).toEqual(["list", "list"]);
});
