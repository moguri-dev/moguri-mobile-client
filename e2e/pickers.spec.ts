import { expect, test, type Page } from "@playwright/test";
import type { Session } from "@moguri-dev/sdk";
import type { FakeGateway } from "../scripts/fake-gateway/server.ts";
import { expectTouchTargets, modelButton, openModels, openSession, options, pairedPhone, pickModel, shot } from "./support.ts";

let gateway: FakeGateway;
test.beforeEach(async ({ page }) => { gateway = await pairedPhone(page); });
test.afterEach(async () => { await gateway.close(); });

const session = (id: string): Session => gateway.snapshot().sessions.find((entry) => entry.id === id)!;
const configures = () => gateway.commands.map((entry) => entry.command).filter((command) => command.type === "session.configure");
async function openOptions(page: Page) {
  await page.getByRole("button", { name: "Change session options" }).click();
  const sheet = page.getByRole("dialog", { name: "Session options" });
  await expect(sheet).toBeVisible();
  return sheet;
}

test("starts a session with a chosen model, effort, context window and Env", async ({ page }) => {
  await page.getByRole("button", { name: "New session" }).click();
  const sheet = await openOptions(page);
  await expect(modelButton(sheet)).toHaveText("Fixture Model");
  const picker = await openModels(sheet);
  await expect(picker.getByRole("heading", { level: 3 })).toHaveText(["Fixture Cloud", "Fixture Desk", "Moguri"]);
  await expect(picker.getByRole("listitem")).toHaveText(["Fixture Model", "Fixture Small", "Fixture Local Only", "Fixture Small", "Kupo"]);
  await expect(picker.getByRole("button", { name: "Fixture Model", exact: true })).toHaveAttribute("aria-current", "true");
  await picker.getByRole("button", { name: "Fixture Local Only", exact: true }).click();
  await expect(picker).toHaveCount(0);
  await expect(modelButton(sheet)).toHaveText("Fixture Local Only");
  await expect(sheet.getByLabel("Effort", { exact: true }).locator("option")).toHaveText(["Model default", "High", "Extra high"]);
  await sheet.getByLabel("Effort", { exact: true }).selectOption({ label: "Extra high" });
  await sheet.getByLabel("Context window", { exact: true }).selectOption({ label: "64K tokens" });
  await expect(sheet.getByText("Autonomy, approvals and verbosity are set on your computer.")).toBeVisible();
  for (const locked of ["Autonomy", "Approvals", "Automatic approvals", "Verbosity"]) await expect(sheet.getByLabel(locked, { exact: true })).toHaveCount(0);
  await expectTouchTargets(sheet.locator("select, input, button"));
  await shot(page, "new-session-options-sheet");
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(await options(page, "Options for this session", ["Model", "Effort", "Runs on", "Context window"])).toHaveText(["Fixture Local Only", "Extra high", "Local", "64K tokens"]);
  await expect(page.getByRole("list", { name: "Where to start" }).getByRole("button", { name: /garden-notes/ })).not.toContainText("Its own default");
  await shot(page, "new-session-chosen");
  await page.getByRole("list", { name: "Where to start" }).getByRole("button", { name: /garden-notes/ }).click();
  await expect(await options(page.getByRole("region", { name: "Composer" }), "Session options", ["Model", "Effort", "Runs on", "Context window"])).toHaveText(["Fixture Local Only", "Extra high", "Local", "64K tokens"]);
  const create = gateway.commands[0]!.command as { overrides?: Record<string, unknown> };
  expect(create).toMatchObject({ type: "session.create", projectId: "project-garden", overrides: { modelId: "fixture-local", modelOptions: { thinkingEffort: "xhigh", contextWindow: 64_000 } } });
  expect(Object.keys(create.overrides ?? {}).filter((key) => ["autonomy", "automaticApprovals", "verbosity"].includes(key))).toEqual([]);
});

test("finds a model by searching, under each provider that offers it, and picks one", async ({ page }) => {
  await openSession(page, /Tidy the demo README/);
  const sheet = await openOptions(page), picker = await openModels(sheet), search = picker.getByRole("searchbox", { name: "Search models" });
  await expect(picker.getByRole("button", { name: "Clear search" })).toHaveCount(0);
  await search.fill("small");
  await expect(picker.getByRole("heading", { level: 3 })).toHaveText(["Fixture Cloud", "Fixture Desk"]);
  await expect(picker.getByRole("listitem")).toHaveText(["Fixture Small", "Fixture Small"]);
  await search.fill("no such model");
  await expect(picker.getByRole("status")).toHaveText("No models match.");
  await expect(picker.getByRole("listitem")).toHaveCount(0);
  await picker.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(picker.getByRole("listitem")).toHaveCount(5);
  // The provider's name finds its models, and the keyboard alone picks one.
  await search.fill("desk");
  await expect(picker.getByRole("heading", { level: 3 })).toHaveText(["Fixture Desk"]);
  await expectTouchTargets(picker.locator("input, button"));
  await shot(page, "model-picker-search");
  await search.press("Tab");
  await expect(picker.getByRole("button", { name: "Clear search" })).toBeFocused();
  // Each model is followed by its star.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(picker.getByRole("button", { name: "Star Fixture Local Only" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(picker.getByRole("button", { name: "Fixture Small", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(picker).toHaveCount(0);
  await expect.poll(() => session("session-done").controls.modelId).toBe("fixture-desk-small");
  await expect(modelButton(sheet)).toHaveText("Fixture Small");
  // The other provider's entry of the same model is a different choice.
  await pickModel(sheet, "Fixture Small", { provider: "Fixture Cloud", search: "small" });
  await expect.poll(() => session("session-done").controls.modelId).toBe("fixture-small");
  const reopened = await openModels(sheet);
  await expect(reopened.locator("[aria-current]")).toHaveCount(1);
  await expect(reopened.getByRole("list", { name: "Fixture Cloud" }).getByRole("button", { name: "Fixture Small", exact: true })).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("Escape");
  await expect(reopened).toHaveCount(0);
  await expect(sheet).toBeVisible();
  expect(configures().map((command) => command.controls.modelId)).toEqual(["fixture-desk-small", "fixture-small"]);
});

test("goes back to the computer's defaults, and then sends no choice at all", async ({ page }) => {
  await page.getByRole("button", { name: "New session" }).click();
  const sheet = await openOptions(page);
  await sheet.getByLabel("Runs on", { exact: true }).selectOption({ label: "Sandbox" });
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(await options(page, "Options for this session", ["Model", "Effort", "Runs on"])).toHaveText(["Fixture Model", "Medium", "Sandbox"]);
  await page.getByRole("button", { name: "Use the computer's defaults" }).click();
  await expect(await options(page, "Defaults on your computer", ["Model", "Effort", "Runs on"])).toHaveText(["Fixture Model", "Medium", "Local"]);
  await page.getByRole("list", { name: "Where to start" }).getByRole("button", { name: "Free chat" }).click();
  await expect(page.getByRole("textbox", { name: "Prompt" })).toBeVisible();
  expect(gateway.commands[0]?.command).toEqual({ type: "session.create", projectId: null });
});

test("starts new sessions from the defaults saved on the phone, and tells the computer nothing until one starts", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click();
  const defaults = page.getByRole("region", { name: "New sessions" });
  await expect(defaults.getByRole("radio", { name: "Same as on your computer" })).toBeChecked();
  await expect(await options(defaults, "Defaults on your computer", ["Model", "Effort", "Runs on"])).toHaveText(["Fixture Model", "Medium", "Local"]);
  await defaults.getByRole("radio", { name: "Custom" }).check();
  const sheet = await openOptions(page);
  await pickModel(sheet, "Fixture Small", { provider: "Fixture Cloud" });
  await sheet.getByRole("button", { name: "Done" }).click();
  const saved = (root: Page | typeof defaults) => root.getByRole("group", { name: "Your defaults on this phone" }).locator("dd").first();
  await expect(saved(defaults)).toHaveText("Fixture Small");
  await expectTouchTargets(page.getByRole("main").locator("button"));
  await shot(page, "settings-custom-defaults");
  expect(gateway.commands).toHaveLength(0);

  await page.reload();
  await page.getByRole("button", { name: "New session" }).click();
  await expect(saved(page)).toHaveText("Fixture Small");
  await expect(page.getByText(/It uses the defaults you saved on this phone in Settings/)).toBeVisible();
  await page.getByRole("button", { name: "Use the computer's defaults" }).click();
  await expect(await options(page, "Defaults on your computer", ["Model", "Effort", "Runs on"])).toHaveText(["Fixture Model", "Medium", "Local"]);
  await page.getByRole("button", { name: "Use your saved defaults" }).click();
  await expect(saved(page)).toHaveText("Fixture Small");
  await page.getByRole("list", { name: "Where to start" }).getByRole("button", { name: "Free chat" }).click();
  await expect(page.getByRole("textbox", { name: "Prompt" })).toBeVisible();
  const create = gateway.commands[0]!.command as { overrides?: Record<string, unknown> };
  expect(create).toMatchObject({ type: "session.create", projectId: null, overrides: { modelId: "fixture-small" } });
  expect(Object.keys(create.overrides ?? {}).filter((key) => ["autonomy", "automaticApprovals", "verbosity"].includes(key))).toEqual([]);
});

test("changes the effort, context window, Env and budget of a session, one choice at a time", async ({ page }) => {
  await openSession(page, /Tidy the demo README/);
  const before = session("session-done").controls, line = page.getByRole("region", { name: "Composer" });
  const sheet = await openOptions(page);
  await sheet.getByLabel("Effort", { exact: true }).selectOption({ label: "Low" });
  await expect(await options(line, "Session options", ["Model", "Effort", "Runs on"])).toHaveText(["Fixture Model", "Low", "Local"]);
  await sheet.getByLabel("Context window", { exact: true }).selectOption({ label: "100K tokens" });
  await expect.poll(() => session("session-done").controls.modelOptions).toEqual({ thinkingEffort: "low", contextWindow: 100_000 });
  await sheet.getByLabel("Runs on", { exact: true }).selectOption({ label: "Sandbox" });
  await expect.poll(() => session("session-done").controls.env).toBe("Sandbox");
  await sheet.getByLabel("Budget", { exact: true }).selectOption({ label: "Limit this session" });
  await sheet.getByRole("button", { name: "Set limit" }).click();
  await expect(sheet.getByRole("alert")).toHaveText("Type a token limit, a USD limit or both.");
  await sheet.getByLabel("Token limit", { exact: true }).fill("50000");
  await sheet.getByLabel("USD limit", { exact: true }).fill("2.5");
  await sheet.getByRole("button", { name: "Set limit" }).click();
  await expect.poll(() => session("session-done").controls.budget).toEqual({ kind: "limited", tokens: 50_000, usd: 2.5, basis: "estimate" });
  await expect(sheet.getByText(/Now: 50,000 tokens or \$2\.50\. Counted from estimates/)).toBeVisible();
  await shot(page, "session-options-sheet");
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(await options(line, "Session options", ["Model", "Effort", "Runs on", "Context window", "Budget"])).toHaveText(["Fixture Model", "Low", "Sandbox", "100K tokens", "50,000 tokens or $2.50"]);
  await shot(page, "session-options-changed");
  // Every change carried the whole controls with the locked ones untouched, and none asked to remember the model.
  expect(configures()).toHaveLength(4);
  for (const command of configures()) {
    expect(command).not.toHaveProperty("rememberModelSelection");
    expect(command.controls).toMatchObject({ autonomy: before.autonomy });
    expect(command.controls.automaticApprovals).toEqual(before.automaticApprovals);
    expect(command.controls.verbosity).toEqual(before.verbosity);
  }
  await (await openOptions(page)).getByLabel("Budget", { exact: true }).selectOption({ label: "No session limit" });
  await expect.poll(() => session("session-done").controls.budget).toEqual({ kind: "unlimited" });
});

test("a refused choice leaves the pickers on what the session really runs with", async ({ page }) => {
  await openSession(page, /Tidy the demo README/);
  const sheet = await openOptions(page);
  // The options changed on the computer meanwhile: the phone's choice was made on what is no longer true.
  gateway.touchSession("session-done", { modelOptions: { thinkingEffort: "medium" } });
  await sheet.getByLabel("Effort", { exact: true }).selectOption({ label: "Low" });
  await expect(sheet.getByRole("alert")).toHaveText(/changed on your computer or another device first\. Nothing was applied/);
  await expect(sheet.getByLabel("Effort", { exact: true })).toHaveValue("medium");
  expect(session("session-done").controls.modelOptions?.thinkingEffort).toBe("medium");
  expect(configures()).toHaveLength(0);
  await shot(page, "session-options-refused");
  // The refusal made the phone read again, so the same choice now goes through.
  await sheet.getByLabel("Effort", { exact: true }).selectOption({ label: "Low" });
  await expect.poll(() => session("session-done").controls.modelOptions?.thinkingEffort).toBe("low");
  await expect(sheet.getByRole("alert")).toHaveCount(0);
  // Something else about the session changed, such as its draft on another device: the choice still applies and is sent again by itself.
  gateway.touchSession("session-done");
  await sheet.getByLabel("Effort", { exact: true }).selectOption({ label: "High" });
  await expect.poll(() => session("session-done").controls.modelOptions?.thinkingEffort).toBe("high");
  await expect(sheet.getByRole("alert")).toHaveCount(0);
  // Disabled on the computer after the phone read the list.
  gateway.withdrawModel("fixture-small");
  await pickModel(sheet, "Fixture Small", { provider: "Fixture Cloud" });
  await expect(sheet.getByRole("alert")).toHaveText(/no longer available on your computer\. Nothing was selected in its place/);
  await expect(modelButton(sheet)).toHaveText("Fixture Model");
  const picker = await openModels(sheet);
  await expect(picker.getByRole("listitem")).toHaveText(["Fixture Model", "Fixture Local Only", "Fixture Small", "Kupo"]);
  await expect(picker.getByRole("list", { name: "Fixture Cloud" }).getByRole("listitem")).toHaveText(["Fixture Model"]);
  await picker.getByRole("button", { name: "Close" }).click();
  expect(session("session-done").controls.modelId).toBe("fixture-model");
});

test("offers no change while the session works, and none for a read-only one", async ({ page }) => {
  await openSession(page, /Draft release notes/);
  const sheet = await openOptions(page);
  await expect(sheet.getByRole("status").first()).toHaveText("The session is working. Stop it or wait for it to finish, then change its options.");
  await expect(modelButton(sheet)).toBeDisabled();
  for (const name of ["Effort", "Context window", "Runs on", "Budget"]) await expect(sheet.getByLabel(name, { exact: true })).toBeDisabled();
  await shot(page, "session-options-working");
  expect(configures()).toHaveLength(0);
});

test("asks before an Env change that the model does not follow, and clears the model instead of picking another", async ({ page }) => {
  await openSession(page, /Tidy the demo README/);
  const sheet = await openOptions(page);
  await pickModel(sheet, "Fixture Local Only");
  await expect.poll(() => session("session-done").controls.modelId).toBe("fixture-local");
  page.once("dialog", (dialog) => { expect(dialog.message()).toContain("Fixture Local Only is not offered on Sandbox"); void dialog.dismiss(); });
  await sheet.getByLabel("Runs on", { exact: true }).selectOption({ label: "Sandbox" });
  await expect(sheet.getByLabel("Runs on", { exact: true })).toHaveValue("Local");
  page.once("dialog", (dialog) => void dialog.accept());
  await sheet.getByLabel("Runs on", { exact: true }).selectOption({ label: "Sandbox" });
  await expect.poll(() => session("session-done").controls).toMatchObject({ env: "Sandbox", modelId: null });
  await expect(modelButton(sheet)).toHaveText("Not selected");
  const picker = await openModels(sheet);
  await expect(picker.getByRole("listitem")).toHaveText(["Fixture Model", "Fixture Small", "Kupo"]);
  await expect(picker.locator("[aria-current]")).toHaveCount(0);
});

test("chooses how Kupo routes from what the computer says is ready", async ({ page }) => {
  await openSession(page, /Tidy the demo README/);
  const sheet = await openOptions(page);
  await pickModel(sheet, "Kupo");
  await expect(sheet.getByLabel("Kupo routing", { exact: true })).toHaveValue("balanced");
  await expect(sheet.getByLabel("Kupo routing", { exact: true }).locator("option")).toHaveText(["Balanced", "Savings", "Dynamic"]);
  await expect(sheet.getByText("Chosen by Kupo")).toBeVisible();
  await expect(sheet.getByLabel("Effort", { exact: true })).toHaveCount(0);
  await expect(sheet.getByLabel("Context window", { exact: true }).locator("option")).toHaveText(["Model default", "200K tokens", "100K tokens"]);
  await sheet.getByLabel("Kupo routing", { exact: true }).selectOption({ label: "Savings" });
  await expect.poll(() => session("session-done").controls).toMatchObject({ modelId: "kupo", kupoMode: "savings" });
  await shot(page, "session-options-kupo");
});

test("shows which model decides for Kupo and what a slow local decision cost, with nothing to change here", async ({ page }) => {
  await openSession(page, /Tidy the demo README/);
  const sheet = await openOptions(page);
  await expect(sheet.getByText("Kupo decision model")).toHaveCount(0);
  await pickModel(sheet, "Kupo");
  const row = sheet.getByText("Kupo decision model").locator("xpath=..");
  await expect(row).toHaveText("Kupo decision model Automatic");
  await expect(sheet.getByText("It picks how Kupo routes each prompt. Change it on your computer.")).toBeVisible();
  gateway.chooseDecisionModel("fixture-local");
  await expect(row).toHaveText("Kupo decision model Fixture Local Only");
  await expect(row.locator("select, input, button")).toHaveCount(0);
  await shot(page, "session-options-kupo-decision");
  await sheet.getByRole("button", { name: "Done" }).click();
  const warning = 'Decisions run on the local model "fixture-local". Local decision models are usually slower than small hosted ones, so each routed turn may wait longer before it starts. This decision took 7.3 s.';
  gateway.recordDecision("session-done", "turn-d", { modelId: "fixture-local", location: "local", latencyMs: 7300, warnings: [{ code: "local-decision-model-slow", message: warning, modelId: "fixture-local", latencyMs: 7300 }] });
  const chat = page.getByRole("list", { name: "Conversation" });
  await expect(chat.getByText("Kupo decided with Fixture Local Only (local) in 7.3 s")).toBeVisible();
  await expect(chat.getByText(warning)).toBeVisible();
  // Not only on the page: above the composer, which sticks to the bottom of the screen.
  await expect.poll(async () => {
    const [said, composer] = await Promise.all([chat.getByText(warning).boundingBox(), page.getByRole("region", { name: "Composer" }).boundingBox()]);
    return said!.y + said!.height <= composer!.y;
  }).toBe(true);
  await shot(page, "kupo-decision");
  await page.getByRole("tab", { name: "Insights" }).click();
  await expect(page.getByRole("region", { name: "Insights" }).getByText("Kupo decision model", { exact: true }).locator("xpath=following-sibling::dd")).toHaveText("Fixture Local Only (set on your computer)");
  expect(gateway.commands.map((entry) => entry.command.type)).toEqual(["session.configure"]);
});

test("starts Ask Moguri, shows what it is and drafts a prompt from a starter", async ({ page }) => {
  await page.getByRole("button", { name: "New session" }).click();
  await page.getByRole("list", { name: "Where to start" }).getByRole("button", { name: /^Ask Moguri/ }).click();
  await expect(page.getByRole("heading", { name: "Ask Moguri New session", exact: true })).toBeVisible();
  const intro = page.getByRole("region", { name: "Ask Moguri" });
  await expect(intro.getByRole("heading", { name: "Ask Moguri anything" })).toBeVisible();
  await expect(intro.getByText("Ask about features, setup or a problem. Moguri answers from its bundled docs and code. Pick a starter to draft a prompt.")).toBeVisible();
  await expect(intro.getByRole("group", { name: "Learn Moguri" }).getByRole("button")).toHaveText(["Env choices", "Worktrees and PRs"]);
  await expectTouchTargets(intro.getByRole("button"));
  await shot(page, "ask-moguri");
  await intro.getByRole("button", { name: "Pick models" }).click();
  await expect(page.getByRole("textbox", { name: "Prompt" })).toHaveValue(/^Explain how fixed models and kupo routing differ/);
  expect(gateway.commands[0]?.command).toEqual({ type: "session.create", projectId: null, reference: "moguri" });
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(intro).toHaveCount(0);
  await page.getByRole("button", { name: "Back to list" }).click();
  await page.getByRole("tab", { name: "Sessions" }).click();
  await expect(page.getByRole("list", { name: "Sessions" }).getByRole("button", { name: /Ask Moguri New session/ })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search sessions" }).fill("ask moguri");
  await expect(page.getByRole("list", { name: "Sessions" }).getByRole("listitem")).toHaveCount(1);
  await shot(page, "ask-moguri-in-list");
});

test("says why Ask Moguri cannot start, and starts nothing", async ({ page }) => {
  const sessions = gateway.snapshot().sessions.length;
  await page.getByRole("button", { name: "New session" }).click();
  const sheet = await openOptions(page);
  await sheet.getByLabel("Runs on", { exact: true }).selectOption({ label: "Sandbox" });
  await sheet.getByRole("button", { name: "Done" }).click();
  const ask = page.getByRole("list", { name: "Where to start" }).getByRole("button", { name: /^Ask Moguri/ });
  await ask.click();
  await expect(page.getByRole("alert")).toHaveText(/Ask Moguri reads the Moguri docs and code on your computer, so it has to run on Local\. Choose Local under Runs on/);
  await shot(page, "ask-moguri-refused");
  await page.getByRole("button", { name: "Use the computer's defaults" }).click();
  gateway.withoutReference();
  await ask.click();
  await expect(page.getByRole("alert")).toHaveText(/has no bundled Moguri docs and code, so Ask Moguri cannot start/);
  await expect(page.getByRole("heading", { name: "New session", exact: true })).toBeVisible();
  expect(gateway.snapshot().sessions).toHaveLength(sessions);
});
