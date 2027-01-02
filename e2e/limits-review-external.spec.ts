import { expect, test, type Page } from "@playwright/test";
import { claudeAgentModelInfo, type Session } from "@moguri-dev/sdk";
import { EXTERNAL_BACKGROUND, EXTERNAL_REQUEST, EXTERNAL_TERMINAL } from "../scripts/fake-gateway/external.ts";
import type { FakeGateway } from "../scripts/fake-gateway/server.ts";
import { expectTouchTargets, modelButton, openModels, openSession, pairedPhone, pickModel, shot } from "./support.ts";

let gateway: FakeGateway;
test.beforeEach(async ({ page }) => { gateway = await pairedPhone(page); });
test.afterEach(async () => { await gateway.close(); });

const session = (id: string): Session => gateway.snapshot().sessions.find((entry) => entry.id === id)!;
const sent = (type: string) => gateway.commands.map((entry) => entry.command).filter((command) => command.type === type);
const pane = (page: Page, name: string) => page.getByRole("tablist", { name: "Session views" }).getByRole("tab", { name }).click();
async function openOptions(page: Page) {
  await page.getByRole("button", { name: "Change session options" }).click();
  const sheet = page.getByRole("dialog", { name: "Session options" });
  await expect(sheet).toBeVisible();
  return sheet;
}

test("shows when a usage limit resets and lets the chat continue by itself then", async ({ page }) => {
  gateway.continueAfterLimit(false);
  gateway.limitStop("session-done");
  await openSession(page, /Tidy the demo README/);
  const limit = page.getByRole("region", { name: "Usage limit" });
  await expect(limit.getByRole("heading", { name: "Claude Code usage limit" })).toBeVisible();
  await expect(limit.getByLabel("Limit reset").locator("dt")).toHaveText(["Resets"]);
  const automatic = limit.getByRole("checkbox", { name: "Continue automatically at reset" });
  await expect(automatic).not.toBeChecked();
  await expectTouchTargets(limit.locator("button, label"));
  await shot(page, "limit-reset");
  await automatic.click();
  await expect.poll(() => session("session-done").interruption?.limit?.automatic).toBe(true);
  await expect(automatic).toBeChecked();
  await expect(limit.getByText(/Continues automatically at/)).toBeVisible();
  await limit.getByRole("button", { name: "Dismiss" }).click();
  await expect(limit).toHaveCount(0);
  expect(session("session-done").interruption).toBeUndefined();
});

test("continues every limit-stopped chat at its reset from the session list, and says which cannot", async ({ page }) => {
  gateway.continueAfterLimit(false);
  gateway.limitStop("session-done");
  gateway.limitStop("session-running");
  gateway.limitStop("session-approval", { resumeAt: null });
  await page.getByRole("tab", { name: "Sessions" }).click();
  await page.getByRole("button", { name: "Continue all at reset (2)" }).click();
  await expect(page.getByText(/^2 chats will continue when the limit resets\./)).toBeVisible();
  await expect(page.getByRole("button", { name: /Continue all at reset/ })).toHaveCount(0);
  expect(sent("session.limit.continue_at_reset")).toHaveLength(2);
  expect(session("session-approval").interruption?.limit?.automatic).toBeUndefined();
  await shot(page, "continue-all");
});

test("cannot continue by itself at a limit that reported no reset time", async ({ page }) => {
  gateway.limitStop("session-done", { resetsAt: null, resumeAt: null });
  await openSession(page, /Tidy the demo README/);
  const limit = page.getByRole("region", { name: "Usage limit" });
  await expect(limit.getByRole("checkbox", { name: "Continue automatically at reset" })).toBeDisabled();
  await expect(limit.getByText("Claude Code reported no reset time for this limit, so only you can continue this chat.")).toBeVisible();
  await limit.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(limit).toHaveCount(0);
});

test("stars one provider's model, lists it under Starred and unstars it", async ({ page }) => {
  await page.getByRole("button", { name: "New session" }).click();
  const sheet = await openOptions(page), picker = await openModels(sheet);
  await expect(picker.getByRole("heading", { level: 3 })).toHaveText(["Fixture Cloud", "Fixture Desk", "Moguri"]);
  const star = picker.getByRole("list", { name: "Fixture Desk" }).getByRole("button", { name: "Star Fixture Small" });
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await star.click();
  await expect(picker.getByRole("heading", { level: 3 })).toHaveText(["Starred", "Fixture Cloud", "Fixture Desk", "Moguri"]);
  expect(gateway.snapshot().settings.values.favoriteModels).toEqual(["fixture-desk-small"]);
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await expect(picker.getByRole("list", { name: "Fixture Cloud" }).getByRole("button", { name: "Star Fixture Small" })).toHaveAttribute("aria-pressed", "false");
  await expectTouchTargets(picker.getByRole("button"));
  await shot(page, "model-picker-starred");
  await picker.getByRole("list", { name: "Starred" }).getByRole("button", { name: "Fixture Small", exact: true }).click();
  await expect(picker).toHaveCount(0);
  await expect(modelButton(sheet)).toHaveText("Fixture Small");
  const again = await openModels(sheet);
  await again.getByRole("list", { name: "Starred" }).getByRole("button", { name: "Star Fixture Small" }).click();
  await expect(again.getByRole("heading", { level: 3 })).toHaveText(["Fixture Cloud", "Fixture Desk", "Moguri"]);
  expect(gateway.snapshot().settings.values.favoriteModels).toEqual([]);
});

test("turns Ultracode on for a Claude Code agent chat, and offers it for no other model", async ({ page }) => {
  gateway.offerModel(claudeAgentModelInfo("sonnet"));
  await openSession(page, /Tidy the demo README/);
  const sheet = await openOptions(page);
  await expect(sheet.getByRole("checkbox", { name: "Ultracode" })).toHaveCount(0);
  await pickModel(sheet, claudeAgentModelInfo("sonnet").name);
  const ultracode = sheet.getByRole("checkbox", { name: "Ultracode" });
  await expect(ultracode).not.toBeChecked();
  await ultracode.click();
  await expect.poll(() => session("session-done").controls.ultracode).toBe(true);
  expect(session("session-done").controls.modelId).toBe("claude-agent.sonnet");
  await shot(page, "ultracode");
  await pickModel(sheet, "Fixture Model");
  await expect(sheet.getByRole("checkbox", { name: "Ultracode" })).toHaveCount(0);
  await expect.poll(() => session("session-done").controls.ultracode).toBeUndefined();
});

test("writes a review note on a line, resolves it, reopens it and sends it to the agent", async ({ page }) => {
  await openSession(page, /Tidy the demo README/);
  await pane(page, "Review");
  const notes = page.getByRole("region", { name: "Review notes" });
  await expect(notes.getByText(/^No review notes\./)).toBeVisible();
  const change = page.getByRole("region", { name: "Changes in src/widgets/demo-widget.ts" });
  await change.getByRole("button", { name: /^Comment on line \d+$/ }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add a review note" });
  await sheet.getByRole("textbox", { name: "Note" }).fill("Generated note: keep the old name.");
  await sheet.getByRole("combobox", { name: "Severity" }).selectOption({ label: "Issue" });
  await shot(page, "review-note-add");
  await sheet.getByRole("button", { name: "Add note" }).click();
  await expect(sheet).toHaveCount(0);
  const note = notes.getByRole("listitem");
  await expect(note).toHaveCount(1);
  await expect(note.getByText("Generated note: keep the old name.")).toBeVisible();
  await expect(note.getByText("Issue", { exact: true })).toBeVisible();
  await note.getByRole("button", { name: /^Resolve the note on/ }).click();
  await expect(note.getByText("Resolved", { exact: true })).toBeVisible();
  await expect(notes.getByRole("button", { name: /^Send/ })).toHaveCount(0);
  await note.getByRole("button", { name: "Reopen" }).click();
  await shot(page, "review-notes");
  await notes.getByRole("button", { name: "Send 1 note to the agent" }).click();
  await expect(note.getByText("Sent to the agent")).toBeVisible();
  expect(session("session-done").queue[0]?.text).toContain("Generated note: keep the old name.");
  expect(gateway.snapshot().reviewNotes?.[0]).toMatchObject({ state: "sent", severity: "issue", path: "src/widgets/demo-widget.ts" });
});

test("starts a review only after showing its cost, shows it running, stops it and shows a finished one", async ({ page }) => {
  await openSession(page, /Tidy the demo README/);
  await pane(page, "Review");
  const agent = page.getByRole("region", { name: "Review agent" });
  await agent.getByRole("button", { name: "Review this change" }).click();
  const ask = page.getByRole("dialog", { name: "Start a review" });
  await expect(ask.getByLabel("Review to start").locator("dt")).toHaveText(["Change", "Reviewer", "Sent", "Cost"]);
  await expect(ask.getByText("1 request, about 4,200 tokens, about $0.0123")).toBeVisible();
  await expect(ask.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expectTouchTargets(ask.getByRole("button"));
  await shot(page, "review-cost");
  await ask.getByRole("button", { name: "Cancel" }).click();
  expect(sent("review.run.start")).toHaveLength(0);
  await agent.getByRole("button", { name: "Review this change" }).click();
  await ask.getByRole("button", { name: /^Start review/ }).click();
  await expect(ask).toHaveCount(0);
  expect(sent("review.run.start")).toMatchObject([{ sessionId: "session-done", target: "local", confirmCost: true }]);
  await expect(agent.getByRole("status")).toContainText("Running");
  await agent.getByRole("button", { name: "Stop the review" }).click();
  await expect(agent.getByRole("status")).toContainText("Stopped");
  await agent.getByRole("button", { name: "Review this change" }).click();
  await ask.getByRole("button", { name: /^Start review/ }).click();
  await expect(agent.getByRole("status")).toContainText("Running");
  gateway.reviews.finish("session-done");
  await expect(agent.getByRole("status")).toContainText("Finished: 1 finding");
  await expect(page.getByRole("region", { name: "Review notes" }).getByText("Review agent")).toBeVisible();
  await shot(page, "review-finished");
});

test("cannot start a review while the computer has no review model", async ({ page }) => {
  gateway.reviews.chooseModel(null);
  await openSession(page, /Tidy the demo README/);
  await pane(page, "Review");
  await page.getByRole("region", { name: "Review agent" }).getByRole("button", { name: "Review this change" }).click();
  const ask = page.getByRole("dialog", { name: "Start a review" });
  await expect(ask.getByText(/The review agent has no model yet/)).toBeVisible();
  await expect(ask.getByRole("button", { name: /^Start review/ })).toHaveCount(0);
});

/** Opens the review of a pull request from the project's list, in a chat that is not linked to it. */
async function openPullReview(page: Page, title: RegExp) {
  await openSession(page, /Draft release notes/);
  await pane(page, "Code change");
  await page.getByRole("tab", { name: "Open or link" }).click();
  await page.getByRole("list", { name: "Project pull requests" }).getByRole("button", { name: title }).click();
  await page.getByRole("button", { name: "Review with the agent" }).click();
}

test("reviews a pull request without a chat: cost first, stop, notes, resolve and send", async ({ page }) => {
  await openPullReview(page, /Rename the sample widget/);
  const agent = page.getByRole("region", { name: "Review agent" }), ask = page.getByRole("dialog", { name: "Start a review" });
  await expect(page.getByLabel("Pull request state")).toContainText("Open demo-rename into main at aaaaaaa");
  await agent.getByRole("button", { name: "Review this pull request" }).click();
  await expect(ask.getByLabel("Review to start").locator("dt")).toHaveText(["Change", "Files", "Work items", "Reviewer", "Sent", "Cost"]);
  await expect(ask.getByText(/^Skipped as a work item: other-owner/)).toBeVisible();
  await expectTouchTargets(ask.locator("button, summary"));
  await shot(page, "pull-review-cost");
  expect(sent("review.run.start")).toHaveLength(0);
  await ask.getByRole("button", { name: /^Start review/ }).click();
  await expect(agent.getByRole("status")).toContainText("Running");
  expect(sent("review.run.start")).toMatchObject([{ projectId: "project-sample", pullRequest: 12, expectedHeadSha: "a".repeat(40), confirmCost: true }]);
  await agent.getByRole("button", { name: "Stop the review" }).click();
  await expect(agent.getByRole("status")).toContainText("Stopped");
  await agent.getByRole("button", { name: "Review this pull request" }).click();
  await ask.getByRole("button", { name: /^Start review/ }).click();
  await expect(agent.getByRole("status")).toContainText("Running");
  gateway.reviews.finish({ projectId: "project-sample", pullRequest: 12 });
  await expect(agent.getByRole("status")).toContainText("Finished: 1 finding");
  const notes = page.getByRole("region", { name: "Review notes" }), note = notes.getByRole("listitem");
  await expect(note.getByText("src/widgets/demo-widget.ts:2")).toBeVisible();
  await note.getByRole("button", { name: /^Resolve the note on/ }).click();
  await expect(note.getByText("Resolved", { exact: true })).toBeVisible();
  await note.getByRole("button", { name: "Reopen" }).click();
  await expectTouchTargets(page.getByRole("region", { name: "Review of pull request 12" }).locator("button, summary"));
  await shot(page, "pull-review-notes");
  await notes.getByRole("button", { name: "Send 1 note to the agent" }).click();
  await expect(note.getByText("Review agent, sent to Tidy the demo README")).toBeVisible();
  expect(session("session-done").queue[0]?.text).toContain("Generated finding");
});

test("picks the files of a large pull request from a fork, and says why no chat can take its notes", async ({ page }) => {
  gateway.setPull(13, { title: "Generated fork change", draft: true, headRepository: "sample-fork/sample-project" });
  gateway.reviews.oversize(true);
  await openPullReview(page, /Generated fork change/);
  await expect(page.getByLabel("Pull request state")).toContainText("OpenDraftFork");
  await page.getByRole("button", { name: "Review this pull request" }).click();
  const ask = page.getByRole("dialog", { name: "Start a review" });
  await expect(ask.getByRole("alert")).toContainText("larger than 512 KiB");
  await expect(ask.getByRole("button", { name: /^Start review/ })).toHaveCount(0);
  await ask.getByRole("checkbox", { name: /demo-widget\.ts/ }).check();
  await ask.getByRole("button", { name: "Use 1 file" }).click();
  await expect(ask.getByText("Left out, because you did not pick them: docs/logo.png.")).toBeVisible();
  await shot(page, "pull-review-files");
  await ask.getByRole("button", { name: /^Start review/ }).click();
  await expect(page.getByRole("region", { name: "Review agent" }).getByRole("status")).toContainText("Running");
  expect(sent("review.run.start")).toMatchObject([{ pullRequest: 13, paths: ["src/widgets/demo-widget.ts"] }]);
  gateway.reviews.finish({ projectId: "project-sample", pullRequest: 13 });
  await expect(page.getByText(/comes from the fork sample-fork\/sample-project and no chat is linked to it/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Send/ })).toHaveCount(0);
});

test("shows no External tab until the computer watches external sessions", async ({ page }) => {
  await expect(page.getByRole("tablist", { name: "Home" }).getByRole("tab")).toHaveText(["Inbox (2)", "Sessions"]);
  gateway.external.observe();
  await expect(page.getByRole("tablist", { name: "Home" }).getByRole("tab")).toHaveText(["Inbox (3)", "Sessions", "External"]);
});

test("answers an external session's permission request from the Inbox", async ({ page }) => {
  gateway.external.observe();
  await page.getByRole("list", { name: "External requests" }).getByRole("button", { name: /allow Bash\?/ }).click();
  const request = page.getByRole("region", { name: "Permission request" });
  await expect(request.getByText("npm test -- widgets")).toBeVisible();
  await expectTouchTargets(request.getByRole("button"));
  await shot(page, "external-request");
  await request.getByRole("button", { name: "Allow once" }).click();
  await expect(request).toHaveCount(0);
  expect(sent("external.approval.respond")).toEqual([{ type: "external.approval.respond", requestId: EXTERNAL_REQUEST, allow: true }]);
  await page.getByRole("tab", { name: "Insights" }).click();
  await expect(page.getByRole("list", { name: "Answered requests" }).getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: "Back to list" }).click();
  await expect(page.getByRole("tablist", { name: "Home" }).getByRole("tab")).toHaveText(["Inbox (2)", "Sessions", "External"]);
});

test("answers an external session's questions from the Inbox and follows the session", async ({ page }) => {
  gateway.external.observe(); gateway.external.ask();
  await page.getByRole("list", { name: "External requests" }).getByRole("button", { name: /Which generated colour\?/ }).click();
  const form = page.getByRole("region", { name: "Questions" }), follow = page.getByRole("button", { name: "Notify me about this session" });
  await expectTouchTargets(form.getByRole("button"));
  await form.getByRole("radio", { name: /Red/ }).check(); await form.getByRole("checkbox", { name: "Docs" }).check();
  await follow.click(); await expect(follow).toHaveAttribute("aria-pressed", "true");
  await shot(page, "external-question");
  await form.getByRole("button", { name: "Send answers" }).click();
  await expect(form).toHaveCount(0);
  expect(sent("external.question.answer")).toEqual([{ type: "external.question.answer", requestId: "external-question-1", answers: [{ choices: [0] }, { choices: [1] }] }]);
  expect(sent("external.follow")).toEqual([{ type: "external.follow", id: EXTERNAL_TERMINAL, follow: true }]);
});

test("lists external sessions, reads one, and sends and withdraws a message", async ({ page }) => {
  gateway.external.observe();
  await page.getByRole("tab", { name: "External" }).click();
  const rows = page.getByRole("list", { name: "External sessions" }).getByRole("button");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Generated widget tidy-up");
  await expect(rows.first()).toContainText("1 to answer");
  await expectTouchTargets(rows);
  await shot(page, "external-list");
  await rows.first().click();
  await expect(page.getByRole("list", { name: "Conversation" }).getByText("The widget is renamed.")).toBeVisible();
  await page.getByRole("button", { name: "Show earlier messages" }).click();
  await expect(page.getByText("Generated prompt: tidy the sample widget.")).toBeAttached();
  const steer = page.getByRole("region", { name: "Message to Claude Code" });
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await steer.getByRole("textbox").fill("Generated note: skip the slow test.");
  await steer.getByRole("button", { name: "Send message" }).click();
  const waiting = page.getByRole("region", { name: "Waiting messages" });
  await expect(waiting.getByText("Generated note: skip the slow test.")).toBeVisible();
  await shot(page, "external-session");
  await waiting.getByRole("button", { name: "Withdraw the message" }).click();
  await expect(waiting).toHaveCount(0);
  expect(gateway.snapshot().external?.sessions.find((entry) => entry.id === EXTERNAL_TERMINAL)?.notes).toEqual([]);
});

test("prompts and stops a background external session", async ({ page }) => {
  gateway.external.observe();
  gateway.external.idle(EXTERNAL_BACKGROUND);
  await page.getByRole("tab", { name: "External" }).click();
  await page.getByRole("list", { name: "External sessions" }).getByRole("button").nth(1).click();
  const steer = page.getByRole("region", { name: "Message to Claude Code" });
  await steer.getByRole("textbox").fill("Generated prompt: also weed bed two.");
  await steer.getByRole("button", { name: "Send prompt" }).click();
  await page.getByRole("tab", { name: "Insights" }).click();
  await expect(page.getByRole("list", { name: "Sent to this session" }).getByRole("listitem")).toContainText(["Prompt"]);
  expect(sent("external.prompt.send")).toEqual([{ type: "external.prompt.send", id: EXTERNAL_BACKGROUND, text: "Generated prompt: also weed bed two." }]);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect.poll(() => gateway.snapshot().external?.sessions.find((entry) => entry.id === EXTERNAL_BACKGROUND)?.state).toBe("stopped");
  await shot(page, "external-background");
});

test("opens an external session from a tapped notification", async ({ page }) => {
  gateway.external.observe();
  await expect(page.getByRole("tab", { name: "External" })).toBeVisible();
  await page.evaluate((id) => { location.hash = `#external=${id}`; }, EXTERNAL_TERMINAL);
  await expect(page.getByRole("region", { name: "Permission request" })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
});

test("lists the computer's accounts with their own usage under Settings, read-only", async ({ page }) => {
  gateway.observeAccounts();
  await page.getByRole("button", { name: "Settings" }).click();
  const accounts = page.getByRole("region", { name: "Accounts", exact: true });
  const claude = accounts.getByRole("region", { name: "Claude accounts" }).getByRole("listitem");
  await expect(claude).toHaveCount(4);
  await expect(claude.first()).toContainText("Personal (max)");
  await expect(claude.first().getByText("Selected")).toBeVisible();
  await expect(claude.nth(1)).toContainText("42%");
  await expect(claude.nth(1)).toContainText("reported during a turn");
  await expect(claude.nth(3)).toContainText("Not signed in");
  await expect(accounts.getByRole("region", { name: "Codex accounts" }).getByRole("listitem")).toHaveCount(1);
  await expect(accounts.getByRole("button")).toHaveCount(0);
  await accounts.scrollIntoViewIfNeeded();
  await shot(page, "settings-accounts");
});

test("continues a limit-stopped chat on another account only after asking", async ({ page }) => {
  gateway.offerModel(claudeAgentModelInfo("sonnet"));
  gateway.observeAccounts();
  gateway.limitStop("session-done");
  await openSession(page, /Tidy the demo README/);
  const other = page.getByRole("region", { name: "Continue on something else" });
  const accounts = other.getByRole("list", { name: "Other Claude Code accounts" });
  await expect(accounts.getByRole("listitem")).toHaveCount(4);
  await expect(accounts.getByRole("button")).toHaveCount(1);
  await expect(accounts.getByText("It is not signed in.")).toBeVisible();
  await expectTouchTargets(other.locator("button, summary"));
  await shot(page, "limit-alternatives");
  await accounts.getByRole("button", { name: /Work \(max\)/ }).click();
  const ask = page.getByRole("dialog", { name: "Continue on Work (max)?" });
  await expect(ask.getByRole("button", { name: "Cancel" })).toBeFocused();
  await shot(page, "limit-switch-ask");
  await ask.getByRole("button", { name: "Cancel" }).click();
  expect(sent("session.limit.switch")).toHaveLength(0);
  await accounts.getByRole("button", { name: /Work \(max\)/ }).click();
  await ask.getByRole("button", { name: "Continue on Work (max)" }).click();
  await expect(page.getByRole("region", { name: "Usage limit" })).toHaveCount(0);
  await expect(page.getByLabel("Conversation").getByText("Continuing the interrupted work on Work (max).")).toBeVisible();
  expect(sent("session.limit.switch")).toEqual([{ type: "session.limit.switch", sessionId: "session-done", alternative: { kind: "account", accountId: "account-work" } }]);
  expect(gateway.snapshot().harnessAccounts?.harnesses[0]?.activeAccountId).toBe("account-work");
});
