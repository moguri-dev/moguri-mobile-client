import { expect, test, type Locator, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { startFakeGateway, type FakeGateway } from "../scripts/fake-gateway/server.ts";

let gateway: FakeGateway;
test.beforeEach(async ({ page }) => {
  gateway = await startFakeGateway({ pairingCode: "ABCD-1234", staticDir: fileURLToPath(new URL("../dist", import.meta.url)) });
  await page.goto(`${gateway.origin}/#pair=abcd-1234`);
  await page.getByRole("button", { name: "Pair" }).click();
});
test.afterEach(async () => { await gateway.close(); });

async function shot(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits the screen`).toBe(true);
  if (process.env.MOGURI_SHOTS) await page.screenshot({ path: `${process.env.MOGURI_SHOTS}/${test.info().project.name}-${name}.png` });
}
/** The values of a named group of options, after checking what each one is called. */
async function options(root: Page | Locator, name: string, names: string[]) {
  const group = root.getByRole("group", { name });
  await expect(group.locator("dt")).toHaveText(names);
  return group.locator("dd");
}
const SESSION = ["Model", "Effort", "Runs on"];

test("shows the model, effort and Env a session runs with, in the composer and in Insights", async ({ page }) => {
  await page.getByRole("tab", { name: "Sessions" }).click();
  await page.getByRole("button", { name: /Tidy the demo README/ }).click();
  await expect(await options(page.getByRole("region", { name: "Composer" }), "Session options", SESSION)).toHaveText(["Fixture Model", "High", "Local"]);
  await shot(page, "session-options");
  await page.getByRole("tab", { name: "Insights" }).click();
  await expect(page.getByRole("region", { name: "Insights" }).getByText("Effort", { exact: true }).locator("xpath=following-sibling::dd")).toHaveText("High");
  await page.getByRole("button", { name: "Back to list" }).click();
  await page.getByRole("button", { name: /Draft release notes/ }).click();
  await expect(await options(page, "Session options", SESSION)).toHaveText(["Fixture Model", "Model default", "Local"]);
});

test("shows what the computer's defaults resolve to before starting a session, and the new session has them", async ({ page }) => {
  await page.getByRole("button", { name: "New session" }).click();
  await expect(await options(page, "Defaults on your computer", ["Model", "Effort", "Runs on"])).toHaveText(["Fixture Model", "Medium", "Local"]);
  const places = page.getByRole("list", { name: "Where to start" });
  await expect(places.getByRole("button")).toHaveText(["Free chat", /^Ask Moguri/, /^garden-notes\s*Its own default: Fixture Small, effort: Provider controlled$/, "sample-project"]);
  await shot(page, "new-session-defaults");
  await places.getByRole("button", { name: "Free chat" }).click();
  await expect(await options(page, "Session options", SESSION)).toHaveText(["Fixture Model", "Medium", "Local"]);
  expect(gateway.commands[0]?.command).toEqual({ type: "session.create", projectId: null });
});

test("a project with its own default model starts with it", async ({ page }) => {
  await page.getByRole("button", { name: "New session" }).click();
  await page.getByRole("list", { name: "Where to start" }).getByRole("button", { name: /garden-notes/ }).click();
  await expect(await options(page, "Session options", SESSION)).toHaveText(["Fixture Small", "Provider controlled", "Local"]);
});

test("finds sessions and projects whatever the accents", async ({ page }) => {
  await page.getByRole("tab", { name: "Sessions" }).click();
  await page.getByRole("searchbox", { name: "Search sessions" }).fill("réadme TIDY");
  await expect(page.getByRole("list", { name: "Sessions" }).getByRole("listitem")).toHaveText([/Tidy the demo README/]);
  await page.getByRole("button", { name: "New session" }).click();
  await page.getByRole("searchbox", { name: "Search projects" }).fill("gärden");
  await expect(page.getByRole("list", { name: "Where to start" }).getByRole("button")).toHaveText(["Free chat", /^garden-notes/]);
});
