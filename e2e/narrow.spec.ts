import { expect, test, type Locator } from "@playwright/test";
import { longText, pngBytes } from "../scripts/fake-gateway/samples.ts";
import type { FakeGateway } from "../scripts/fake-gateway/server.ts";
import { expectTouchTargets, modelButton, openModels, openSession, options, pairedPhone, shot } from "./support.ts";

// The narrowest phone the app supports, in both color schemes: nothing may push the page sideways and every control stays 44 px tall.
test.use({ viewport: { width: 320, height: 640 } });
let gateway: FakeGateway;
test.afterEach(async () => { await gateway.close(); });

for (const colorScheme of ["light", "dark"] as const) {
  test(`session options, attachments and Ask Moguri fit a 320 px screen in ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    gateway = await pairedPhone(page);
    await openSession(page, /Tidy the demo README/);
    const composer = page.getByRole("region", { name: "Composer" });
    await composer.getByLabel("Attach photos").setInputFiles({ name: "a-photo-with-a-rather-long-generated-file-name-for-a-narrow-screen.png", mimeType: "image/png", buffer: Buffer.from(pngBytes(800, 600)) });
    await composer.getByLabel("Attach files").setInputFiles([{ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("generated notes\n") }, { name: "clip.mp4", mimeType: "video/mp4", buffer: Buffer.from("generated") }]);
    await page.getByRole("textbox", { name: "Prompt" }).evaluate((element, pasted) => {
      const data = new DataTransfer();
      data.setData("text/plain", pasted);
      element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, longText());
    await expect(composer.getByRole("list", { name: "Attachments" }).getByRole("listitem")).toHaveCount(3);
    await expect(composer.getByRole("list", { name: "Not attached" })).toContainText("clip.mp4");
    await expectTouchTargets(composer.locator("button, .file-button"));
    await shot(page, `narrow-${colorScheme}-composer`);

    await page.getByRole("button", { name: "Change session options" }).click();
    const sheet = page.getByRole("dialog", { name: "Session options" });
    await sheet.getByLabel("Budget", { exact: true }).selectOption({ label: "Limit this session" });
    await sheet.getByLabel("Token limit", { exact: true }).fill("50000");
    await sheet.getByRole("button", { name: "Set limit" }).click();
    await expect(sheet.getByText(/Now: 50,000 tokens/)).toBeVisible();
    await expectTouchTargets(sheet.locator("select, input, button"));
    expect(await sheet.evaluate((element) => element.scrollWidth <= element.clientWidth), "the sheet does not scroll sideways").toBe(true);
    await shot(page, `narrow-${colorScheme}-options-sheet`);
    await sheet.getByRole("button", { name: "Done" }).click();
    await shot(page, `narrow-${colorScheme}-options-line`);

    await page.getByRole("button", { name: "Back to list" }).click();
    await page.getByRole("button", { name: "New session" }).click();
    await expectTouchTargets(page.getByRole("main").locator("button"));
    await shot(page, `narrow-${colorScheme}-new-session`);
    await page.getByRole("list", { name: "Where to start" }).getByRole("button", { name: /^Ask Moguri/ }).click();
    const intro = page.getByRole("region", { name: "Ask Moguri" });
    await expect(intro.getByRole("heading", { name: "Ask Moguri anything" })).toBeVisible();
    await expectTouchTargets(intro.getByRole("button"));
    await shot(page, `narrow-${colorScheme}-ask-moguri`);
  });
}

test("searches the models and picks one on a 320 px screen", async ({ page }) => {
  gateway = await pairedPhone(page);
  await openSession(page, /Tidy the demo README/);
  await page.getByRole("button", { name: "Change session options" }).click();
  const sheet = page.getByRole("dialog", { name: "Session options" }), picker = await openModels(sheet);
  const fits = () => picker.evaluate((element) => element.scrollWidth <= element.clientWidth);
  await expectTouchTargets(picker.locator("input, button"));
  expect(await fits(), "the model picker does not scroll sideways").toBe(true);
  await shot(page, "narrow-model-picker");
  await picker.getByRole("searchbox", { name: "Search models" }).fill("local");
  await expect(picker.getByRole("heading", { level: 3 })).toHaveText(["Fixture Desk"]);
  // The name matches first, then the model that only its source, a local endpoint, finds.
  await expect(picker.getByRole("listitem")).toHaveText(["Fixture Local Only", "Fixture Small"]);
  await expectTouchTargets(picker.locator("input, button"));
  expect(await fits(), "the filtered model picker does not scroll sideways").toBe(true);
  await shot(page, "narrow-model-picker-search");
  await picker.getByRole("button", { name: "Fixture Local Only", exact: true }).click();
  await expect(picker).toHaveCount(0);
  await expect(modelButton(sheet)).toHaveText("Fixture Local Only");
  await expect.poll(() => gateway.snapshot().sessions.find((entry) => entry.id === "session-done")?.controls.modelId).toBe("fixture-local");
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect((await options(page.getByRole("region", { name: "Composer" }), "Session options", ["Model", "Effort", "Runs on"])).first()).toHaveText("Fixture Local Only");
  await shot(page, "narrow-model-picked");
});

test("session actions, the delete question, the notice and the archived list fit a 320 px screen", async ({ page }) => {
  gateway = await pairedPhone(page);
  await page.getByRole("tab", { name: "Sessions" }).click();
  const rows = page.getByRole("list", { name: "Sessions", exact: true }).getByRole("listitem");
  await expectTouchTargets(page.getByRole("main").locator("button"));
  await shot(page, "narrow-sessions");
  const fits = (sheet: Locator) => sheet.evaluate((element) => element.scrollWidth <= element.clientWidth);
  await rows.filter({ hasText: "Tidy the demo README" }).getByRole("button", { name: "Session actions" }).click();
  const menu = page.getByRole("dialog", { name: "Session actions" });
  await expectTouchTargets(menu.getByRole("button"));
  expect(await fits(menu), "the actions sheet does not scroll sideways").toBe(true);
  await shot(page, "narrow-session-actions");
  await menu.getByRole("button", { name: "Delete" }).click();
  const question = page.getByRole("dialog", { name: "Delete session" });
  await expect(question.getByText("This cannot be undone.")).toBeVisible();
  await expectTouchTargets(question.getByRole("button"));
  expect(await fits(question), "the delete question does not scroll sideways").toBe(true);
  await shot(page, "narrow-session-delete");
  await question.getByRole("button", { name: "Cancel deletion" }).click();
  await expect(rows).toHaveCount(4);

  await rows.filter({ hasText: "Tidy the demo README" }).getByRole("button", { name: "Session actions" }).click();
  await menu.getByRole("button", { name: "Archive" }).click();
  await expect(page.locator(".toast").getByRole("status")).toHaveText("Archived Tidy the demo README.");
  await expectTouchTargets(page.locator(".toast").getByRole("button"));
  await shot(page, "narrow-session-archived");
  await page.getByRole("button", { name: /^Archived/ }).click();
  await expect(page.getByRole("list", { name: "Archived sessions", exact: true }).getByRole("listitem")).toHaveCount(1);
  await expectTouchTargets(page.getByRole("main").locator("button"));
  await shot(page, "narrow-sessions-archived");

  // The header of a session keeps its title and every button on one row.
  await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".toast").getByRole("status")).toHaveText("Restored.");
  await page.locator(".toast").getByRole("button", { name: "Dismiss" }).click();
  await page.getByRole("button", { name: /^Archived/ }).click();
  await rows.getByRole("button", { name: /Draft release notes/ }).click();
  await expect(page.getByRole("button", { name: "Session actions" })).toBeVisible();
  await expectTouchTargets(page.locator("header.bar").getByRole("button"));
  await shot(page, "narrow-session-header");
});

test("keeps the composer at the bottom of a 320 px screen, in an empty chat and in a long one", async ({ page }) => {
  gateway = await pairedPhone(page);
  const composer = page.getByRole("region", { name: "Composer" });
  /** How far the composer's bottom edge is from the bottom of the screen. */
  const gap = async () => {
    const box = await composer.boundingBox();
    return box ? Math.abs(await page.evaluate(() => innerHeight) - (box.y + box.height)) : Infinity;
  };
  await page.getByRole("button", { name: "New session" }).click();
  await page.getByRole("list", { name: "Where to start" }).getByRole("button", { name: "Free chat" }).click();
  await expect(page.getByRole("textbox", { name: "Prompt" })).toBeVisible();
  await expect.poll(gap, "the composer of an empty chat ends at the bottom of the screen").toBeLessThanOrEqual(2);
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), "an empty chat needs no scrolling").toBe(true);
  await expectTouchTargets(page.getByRole("main").locator("button, .file-button"));
  await shot(page, "narrow-empty-chat");

  await page.getByRole("button", { name: "Back to list" }).click();
  await openSession(page, /Tidy the demo README/);
  await expect(page.getByRole("textbox", { name: "Prompt" })).toBeVisible();
  await expect.poll(gap, "the composer of a long chat stays at the bottom of the screen").toBeLessThanOrEqual(2);
  await expect(composer).toBeInViewport();
  await shot(page, "narrow-long-chat");
});
