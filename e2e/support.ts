import { expect, test, type Locator, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { startFakeGateway, type FakeGateway } from "../scripts/fake-gateway/server.ts";

/** A fake gateway that serves the built app, with the phone already paired. */
export async function pairedPhone(page: Page): Promise<FakeGateway> {
  const gateway = await startFakeGateway({ pairingCode: "ABCD-1234", staticDir: fileURLToPath(new URL("../dist", import.meta.url)) });
  await page.goto(`${gateway.origin}/#pair=abcd-1234`);
  await page.getByRole("button", { name: "Pair" }).click();
  await expect(page.getByRole("tab", { name: /Inbox/ })).toBeVisible();
  return gateway;
}

/** Checks that nothing pushes the page sideways, and saves a screenshot when MOGURI_SHOTS names a folder. */
export async function shot(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits the screen`).toBe(true);
  if (process.env.MOGURI_SHOTS) await page.screenshot({ path: `${process.env.MOGURI_SHOTS}/${test.info().project.name}-${name}.png` });
}

export async function openSession(page: Page, title: RegExp) {
  await page.getByRole("tab", { name: "Sessions" }).click();
  await page.getByRole("button", { name: title }).click();
  await expect(page.getByRole("tab", { name: "Chat", exact: true })).toBeVisible();
}

/** The values of a named group of options, after checking what each one is called. */
export async function options(root: Page | Locator, name: string, names: string[]) {
  const group = root.getByRole("group", { name });
  await expect(group.locator("dt")).toHaveText(names);
  return group.locator("dd");
}

/** Every control a finger has to hit is at least 44 px tall. */
export async function expectTouchTargets(controls: Locator) {
  for (const control of await controls.all()) {
    if (!await control.isVisible()) continue;
    const box = await control.boundingBox();
    expect(box?.height ?? 0, `${await control.evaluate((element) => `${element.tagName} ${element.getAttribute("aria-label") ?? element.textContent ?? ""}`.trim().slice(0, 60))} is tall enough to tap`).toBeGreaterThanOrEqual(44);
  }
}

/** The button of a session options sheet that shows the model and opens the model picker. */
export const modelButton = (sheet: Locator) => sheet.getByRole("button", { name: /^Model / });

/** Opens the model picker from a session options sheet. */
export async function openModels(sheet: Locator) {
  await modelButton(sheet).click();
  const picker = sheet.page().getByRole("dialog", { name: "Choose a model" });
  await expect(picker.getByRole("searchbox", { name: "Search models" })).toBeFocused();
  return picker;
}

/** Picks a model in the picker, under one provider when two offer a model of that name, after typing `search` when given. */
export async function pickModel(sheet: Locator, name: string, { provider, search }: { provider?: string; search?: string } = {}) {
  const picker = await openModels(sheet);
  if (search) await picker.getByRole("searchbox", { name: "Search models" }).fill(search);
  await (provider ? picker.getByRole("list", { name: provider }) : picker).getByRole("button", { name, exact: true }).click();
  await expect(picker).toHaveCount(0);
}
