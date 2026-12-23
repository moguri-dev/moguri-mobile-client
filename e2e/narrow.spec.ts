import { expect, test } from "@playwright/test";
import { longText, pngBytes } from "../scripts/fake-gateway/samples.ts";
import type { FakeGateway } from "../scripts/fake-gateway/server.ts";
import { expectTouchTargets, openSession, pairedPhone, shot } from "./support.ts";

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
