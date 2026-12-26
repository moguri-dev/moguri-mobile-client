import { expect, test, type Locator, type Page } from "@playwright/test";
import type { PublicMessage } from "@moguri-dev/sdk";
import { longChat } from "../scripts/fake-gateway/fixtures.ts";
import type { FakeGateway } from "../scripts/fake-gateway/server.ts";
import { expectTouchTargets, openSession, pairedPhone, shot } from "./support.ts";

const SESSION = "session-done", TITLE = /Tidy the demo README/, TURNS = 40;
let gateway: FakeGateway;
test.afterEach(async () => { await gateway.close(); });

/** A generated reply that arrives while the test runs. */
const lateReply = (name: string): PublicMessage => ({ id: `late-${name}`, turnId: `turn-late-${name}`, role: "assistant", text: `Generated late reply ${name}.`, timestamp: new Date(Date.UTC(2026, 0, 3, 9, 0)).toISOString() });
const scrollTop = (page: Page) => page.evaluate(() => document.documentElement.scrollTop);
/** How far the page is from its end. */
const toEnd = (page: Page) => page.evaluate(() => { const view = document.documentElement; return view.scrollHeight - view.scrollTop - view.clientHeight; });
/** The prompt is on the screen and not under the sticky top bar. */
async function expectUnderTopBar(page: Page, prompt: Locator) {
  await expect(prompt).toBeInViewport();
  await expect.poll(async () => {
    const box = await prompt.boundingBox(), bar = await page.locator(".top").boundingBox();
    return box && bar ? box.y - (bar.y + bar.height) : -1;
  }, "the prompt starts below the top bar").toBeGreaterThanOrEqual(0);
}
/** Pairs, fills one session with a long generated chat and opens it. */
async function openLongChat(page: Page) {
  gateway = await pairedPhone(page);
  gateway.addMessages(SESSION, longChat(TURNS));
  await openSession(page, TITLE);
  const chat = page.getByLabel("Conversation");
  await expect(chat.getByText(`Generated prompt ${TURNS}:`)).toBeVisible();
  return chat;
}

test("follows the end, jumps through a long chat and returns to the turn that was left", async ({ page }) => {
  const chat = await openLongChat(page);
  const first = page.getByRole("button", { name: "Go to first prompt" }), latest = page.getByRole("button", { name: "Go to latest message" }), fresh = page.getByRole("button", { name: "Go to new messages" });
  const turnsButton = page.getByRole("button", { name: "Turns", exact: true }), sheet = page.getByRole("dialog", { name: "Turns" });

  await expect.poll(() => toEnd(page), "a session opens at its end").toBeLessThan(2);
  await expect(latest).toHaveCount(0);
  await expect(fresh).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Composer" })).toBeInViewport();
  await shot(page, "chat-end");

  await first.click();
  await expectUnderTopBar(page, chat.getByText("Generated prompt 1:"));
  await expect(latest).toBeVisible();
  await expectTouchTargets(page.locator(".chat-jumps button"));
  await shot(page, "chat-first-prompt");

  const before = await scrollTop(page);
  gateway.addMessages(SESSION, [lateReply("one")]);
  await expect(fresh).toBeVisible();
  await expect(fresh).toHaveText("New messages");
  await expect(latest).toHaveCount(0);
  expect(Math.abs(await scrollTop(page) - before), "a new message does not move a reader who scrolled up").toBeLessThanOrEqual(1);
  await expectUnderTopBar(page, chat.getByText("Generated prompt 1:"));
  await expectTouchTargets(page.locator(".chat-jumps button"));
  const jumps = await page.locator(".chat-jumps").boundingBox(), composer = await page.getByRole("region", { name: "Composer" }).boundingBox();
  expect(jumps!.y + jumps!.height, "the jump buttons end above the composer").toBeLessThanOrEqual(composer!.y + 1);
  await shot(page, "chat-new-messages");

  await fresh.click();
  await expect.poll(() => toEnd(page), "the button goes to the end").toBeLessThan(2);
  await expect(chat.getByText("Generated late reply one.")).toBeInViewport();
  await expect(fresh).toHaveCount(0);
  await expect(latest).toHaveCount(0);
  // Following again: the next message moves the page.
  gateway.addMessages(SESSION, [lateReply("two")]);
  await expect(chat.getByText("Generated late reply two.")).toBeInViewport();
  await expect.poll(() => toEnd(page), "the chat follows new messages at its end").toBeLessThan(2);
  await expect(fresh).toHaveCount(0);

  await turnsButton.click();
  await expect(sheet.getByRole("listitem")).toHaveCount(TURNS);
  await expectTouchTargets(sheet.getByRole("button"));
  expect(await sheet.evaluate((element) => element.scrollWidth <= element.clientWidth), "the sheet does not scroll sideways").toBe(true);
  await shot(page, "chat-turns");
  await sheet.getByRole("button", { name: /Generated prompt 12:/ }).click();
  await expect(sheet).toHaveCount(0);
  const twelfth = chat.getByText("Generated prompt 12:");
  await expectUnderTopBar(page, twelfth);
  await expect(latest).toBeVisible();
  await turnsButton.click();
  await expect(sheet.locator('[aria-current="location"]')).toHaveCount(1);
  await expect(sheet.getByRole("button", { name: /Generated prompt 12:/ })).toHaveAttribute("aria-current", "location");
  await expect(sheet.getByRole("button", { name: /Generated prompt 12:/ })).toBeInViewport();
  await sheet.getByRole("button", { name: "Close" }).click();

  // Another tab starts at its top, and the chat is where it was on the way back.
  await page.getByRole("tab", { name: "Plan" }).click();
  await expect(turnsButton).toHaveCount(0);
  await expect(page.locator(".chat-jumps")).toHaveCount(0);
  expect(await scrollTop(page)).toBe(0);
  await page.getByRole("tab", { name: "Chat", exact: true }).click();
  await expectUnderTopBar(page, twelfth);
  await expect(latest).toBeVisible();

  await page.getByRole("button", { name: "Back to list" }).click();
  gateway.addMessages(SESSION, [lateReply("three")]);
  await openSession(page, TITLE);
  await expectUnderTopBar(page, twelfth);
  await expect(fresh).toBeVisible();
  await shot(page, "chat-reopened");

  // Left at its end, the session opens at its end again.
  await fresh.click();
  await expect(chat.getByText("Generated late reply three.")).toBeInViewport();
  await page.getByRole("button", { name: "Back to list" }).click();
  await openSession(page, TITLE);
  await expect(chat.getByText("Generated late reply three.")).toBeInViewport();
  await expect.poll(() => toEnd(page), "a session left at its end opens there").toBeLessThan(2);
  await expect(latest).toHaveCount(0);
  await expect(fresh).toHaveCount(0);
});

test.describe("on a 320 px screen", () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test("the jump buttons and the Turns sheet fit", async ({ page }) => {
    const chat = await openLongChat(page);
    await page.getByRole("button", { name: "Go to first prompt" }).click();
    await expectUnderTopBar(page, chat.getByText("Generated prompt 1:"));
    gateway.addMessages(SESSION, [lateReply("one")]);
    await expect(page.getByRole("button", { name: "Go to new messages" })).toBeVisible();
    await expectTouchTargets(page.locator(".chat-jumps button, .top button"));
    await shot(page, "narrow-chat-jumps");
    await page.getByRole("button", { name: "Turns", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Turns" });
    await expect(sheet.getByRole("listitem")).toHaveCount(TURNS);
    await expectTouchTargets(sheet.getByRole("button"));
    expect(await sheet.evaluate((element) => element.scrollWidth <= element.clientWidth), "the sheet does not scroll sideways").toBe(true);
    await shot(page, "narrow-chat-turns");
  });
});
