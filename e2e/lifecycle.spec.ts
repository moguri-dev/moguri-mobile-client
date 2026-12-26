import { expect, test, type Page } from "@playwright/test";
import type { Session } from "@moguri-dev/sdk";
import type { FakeGateway } from "../scripts/fake-gateway/server.ts";
import { expectTouchTargets, openSession, pairedPhone, shot } from "./support.ts";

let gateway: FakeGateway;
test.beforeEach(async ({ page }) => { gateway = await pairedPhone(page); });
test.afterEach(async () => { await gateway.close(); });

const session = (id: string): Session | undefined => gateway.snapshot().sessions.find((entry) => entry.id === id);
const sent = () => gateway.commands.map((entry) => entry.command.type);
const rows = (page: Page) => page.getByRole("list", { name: "Sessions", exact: true }).getByRole("listitem");
const archivedRows = (page: Page) => page.getByRole("list", { name: "Archived sessions", exact: true }).getByRole("listitem");
const notice = (page: Page) => page.locator(".toast");
/** Opens the actions of the session that is on screen, from its header. */
async function openActions(page: Page) {
  await page.getByRole("button", { name: "Session actions" }).click();
  const menu = page.getByRole("dialog", { name: "Session actions" });
  await expect(menu).toBeVisible();
  return menu;
}

test("archives a session from inside it without asking, returns to the list and undoes it", async ({ page }) => {
  await openSession(page, /Tidy the demo README/);
  const menu = await openActions(page);
  await expect(menu.getByText(/^sample-project\s*Tidy the demo README$/)).toBeVisible();
  await expect(menu.getByRole("button", { name: "Restore" })).toHaveCount(0);
  await expectTouchTargets(menu.getByRole("button"));
  await shot(page, "session-actions");
  await menu.getByRole("button", { name: "Archive" }).click();
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).filter({ hasText: "Tidy the demo README" })).toHaveCount(0);
  await expect(notice(page).getByRole("status")).toHaveText("Archived Tidy the demo README.");
  expect(session("session-done")).toMatchObject({ status: "archived" });
  await expectTouchTargets(notice(page).getByRole("button"));
  await shot(page, "session-archived-notice");
  await notice(page).getByRole("button", { name: "Undo" }).click();
  await expect(rows(page)).toHaveCount(4);
  await expect(notice(page).getByRole("status")).toHaveText("Restored.");
  expect(session("session-done")).toMatchObject({ status: "idle", archivedAt: null });
  await notice(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(notice(page)).toHaveCount(0);
  expect(sent()).toEqual(["session.archive", "session.restore"]);
});

test("asks before deleting: Cancel keeps the session, confirming deletes it and returns to the list", async ({ page }) => {
  await openSession(page, /Tidy the demo README/);
  await (await openActions(page)).getByRole("button", { name: "Delete" }).click();
  const sheet = page.getByRole("dialog", { name: "Delete session" });
  await expect(sheet.getByText(/^sample-project\s*Tidy the demo README$/)).toBeVisible();
  await expect(sheet.getByText(/permanently deletes the conversation, its saved draft, queued prompts, session content/)).toBeVisible();
  await expect(sheet.getByText("This cannot be undone.")).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Cancel deletion" })).toBeFocused();
  await expectTouchTargets(sheet.getByRole("button"));
  await shot(page, "session-delete-question");
  await sheet.getByRole("button", { name: "Cancel deletion" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Prompt" })).toBeVisible();
  expect(gateway.commands).toHaveLength(0);
  expect(session("session-done")).toBeDefined();

  await (await openActions(page)).getByRole("button", { name: "Delete" }).click();
  await sheet.getByRole("button", { name: "Delete session", exact: true }).click();
  await expect(rows(page)).toHaveCount(3);
  await expect(notice(page).getByRole("status")).toHaveText("Deleted Tidy the demo README.");
  await expect(notice(page).getByRole("button", { name: "Undo" })).toHaveCount(0);
  expect(session("session-done")).toBeUndefined();
  expect(gateway.commands.map((entry) => entry.command)).toEqual([{ type: "session.delete", sessionId: "session-done", expectedRevision: 1, confirm: true }]);
  await page.getByRole("button", { name: /^Archived/ }).click();
  await expect(page.getByText("No archived sessions.")).toBeVisible();
});

test("warns before archiving or deleting stops running work", async ({ page }) => {
  await openSession(page, /Draft release notes/);
  await (await openActions(page)).getByRole("button", { name: "Archive" }).click();
  const asked = page.getByRole("dialog", { name: "Archive session" });
  await expect(asked.getByText('"Draft release notes" is still running. Archiving stops its current work.')).toBeVisible();
  await asked.getByRole("button", { name: "Cancel" }).click();
  expect(gateway.commands).toHaveLength(0);
  await (await openActions(page)).getByRole("button", { name: "Archive" }).click();
  await shot(page, "session-archive-running");
  await asked.getByRole("button", { name: "Stop work and archive" }).click();
  await expect(rows(page)).toHaveCount(3);
  expect(session("session-running")).toMatchObject({ status: "archived", turnId: null });
  expect(gateway.commands[0]?.command).toEqual({ type: "session.archive", sessionId: "session-running", confirmRunning: true });
  await notice(page).getByRole("button", { name: "Dismiss" }).click();

  await rows(page).filter({ hasText: "Run the fixture test suite" }).getByRole("button", { name: "Session actions" }).click();
  await page.getByRole("dialog", { name: "Session actions" }).getByRole("button", { name: "Delete" }).click();
  const sheet = page.getByRole("dialog", { name: "Delete session" });
  await expect(sheet.getByText('"Run the fixture test suite" is still running. Deleting stops its current work.')).toBeVisible();
  await sheet.getByRole("button", { name: "Stop work and delete" }).click();
  await expect(rows(page)).toHaveCount(2);
  expect(gateway.commands[1]?.command).toMatchObject({ type: "session.delete", sessionId: "session-approval", confirm: true, confirmRunning: true });
});

test("shows the computer's reason when it refuses a deletion, and keeps the session", async ({ page }) => {
  gateway.failCleanup(true);
  await page.getByRole("tab", { name: "Sessions" }).click();
  await rows(page).filter({ hasText: "Tidy the demo README" }).getByRole("button", { name: "Session actions" }).click();
  await page.getByRole("dialog", { name: "Session actions" }).getByRole("button", { name: "Delete" }).click();
  const sheet = page.getByRole("dialog", { name: "Delete session" });
  await sheet.getByRole("button", { name: "Delete session", exact: true }).click();
  await expect(sheet.getByRole("alert")).toHaveText(/cleanup script "fixture-cleanup" failed \(exit code 1\), so the session was kept\. Fix the script, or delete the session on your computer, where you can skip the cleanup\./);
  await expect(sheet).toBeVisible();
  expect(session("session-done")).toBeDefined();
  await shot(page, "session-delete-refused");
  // It changed on the computer meanwhile: the confirmation was for what is no longer true, so nothing is deleted.
  gateway.failCleanup(false);
  gateway.touchSession("session-done");
  await sheet.getByRole("button", { name: "Delete session", exact: true }).click();
  await expect(sheet.getByRole("alert")).toHaveText(/changed on your computer or another device first\. Nothing was applied/);
  expect(session("session-done")).toBeDefined();
  // The refusal made the phone read again, so confirming once more deletes it.
  await sheet.getByRole("button", { name: "Delete session", exact: true }).click();
  await expect(rows(page)).toHaveCount(3);
  expect(session("session-done")).toBeUndefined();
});

test("lists archived sessions under Archived, opens one read-only and restores it", async ({ page }) => {
  await page.getByRole("tab", { name: "Sessions" }).click();
  const toggle = page.getByRole("button", { name: /^Archived/ });
  await expect(toggle).toHaveText("Archived");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  // The row's own button, with the keyboard.
  const more = rows(page).filter({ hasText: "Tidy the demo README" }).getByRole("button", { name: "Session actions" });
  await expect(more).toHaveAccessibleDescription(/Tidy the demo README/);
  await more.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("dialog", { name: "Session actions" }).getByRole("button", { name: "Archive" }).click();
  await expect(rows(page)).toHaveCount(3);
  await expect(toggle).toHaveText("Archived (1)");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(archivedRows(page)).toHaveText([/Tidy the demo README/]);
  await expectTouchTargets(page.getByRole("main").locator("button"));
  await shot(page, "sessions-archived");
  await page.getByRole("searchbox", { name: "Search sessions" }).fill("widget");
  await expect(archivedRows(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Show all" }).click();

  await archivedRows(page).getByRole("button", { name: /Tidy the demo README/ }).click();
  await expect(page.getByText("This session is archived. Restore it from its actions to continue.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Prompt" })).toHaveCount(0);
  const menu = await openActions(page);
  await expect(menu.getByRole("button", { name: "Archive" })).toHaveCount(0);
  await expect(menu.getByRole("button", { name: "Delete" })).toBeVisible();
  await menu.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByRole("textbox", { name: "Prompt" })).toBeVisible();
  expect(session("session-done")).toMatchObject({ status: "idle", archivedAt: null });
  await page.getByRole("button", { name: "Back to list" }).click();
  await expect(page.getByText("No archived sessions.")).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
  await toggle.click();
  await expect(rows(page)).toHaveCount(4);
  expect(sent()).toEqual(["session.archive", "session.restore"]);
});

test("continues work that a quit of Moguri interrupted", async ({ page }) => {
  gateway.interrupt("session-running");
  await openSession(page, /Draft release notes/);
  const interrupted = page.getByRole("region", { name: "Interrupted work" });
  await expect(interrupted.getByText("Stopped mid-turn when Moguri quit. Continue asks the agent to check where it left off first.")).toBeVisible();
  await expectTouchTargets(interrupted.getByRole("button"));
  await shot(page, "session-interrupted");
  await interrupted.getByRole("button", { name: "Continue" }).click();
  await expect(interrupted).toHaveCount(0);
  await expect(page.getByLabel("Conversation").getByText("Continuing the interrupted work.")).toBeVisible();
  expect(session("session-running")).toMatchObject({ status: "running", turnId: "turn-r" });
  expect(sent()).toEqual(["session.continue"]);
});
