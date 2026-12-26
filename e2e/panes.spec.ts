import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { startFakeGateway, type FakeGateway } from "../scripts/fake-gateway/server.ts";

let gateway: FakeGateway;
test.beforeEach(async () => { gateway = await startFakeGateway({ pairingCode: "ABCD-1234", staticDir: fileURLToPath(new URL("../dist", import.meta.url)) }); });
test.afterEach(async () => { await gateway.close(); });

/** Set MOGURI_SHOTS to a folder to keep a picture of each pane. */
async function shot(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits the screen`).toBe(true);
  if (process.env.MOGURI_SHOTS) await page.screenshot({ path: `${process.env.MOGURI_SHOTS}/${test.info().project.name}-${name}.png` });
}
async function open(page: Page, session: RegExp) {
  await page.goto(`${gateway.origin}/#pair=abcd-1234`);
  await page.getByRole("button", { name: "Pair" }).click();
  await page.getByRole("tab", { name: "Sessions" }).click();
  await page.getByRole("button", { name: session }).click();
}
const pane = (page: Page, name: string) => page.getByRole("tablist", { name: "Session views" }).getByRole("tab", { name }).click();

test("searches, filters and sorts sessions, and keeps the choice after opening one", async ({ page }) => {
  await page.goto(`${gateway.origin}/#pair=abcd-1234`);
  await page.getByRole("button", { name: "Pair" }).click();
  await page.getByRole("tab", { name: "Sessions" }).click();
  const rows = page.getByRole("list", { name: "Sessions" }).getByRole("listitem");
  await page.getByRole("searchbox", { name: "Search sessions" }).fill("sample DEMO");
  await expect(rows).toHaveCount(1);
  await page.getByRole("searchbox", { name: "Search sessions" }).fill("");
  await page.getByRole("button", { name: "Filter" }).click();
  const sheet = page.getByRole("dialog", { name: "Filter sessions" });
  for (const status of ["Stopped", "Queued", "Idle", "Draft"]) await expect(sheet.getByRole("checkbox", { name: status })).toBeVisible();
  await sheet.getByRole("checkbox", { name: "Queued" }).check();
  await shot(page, "filters");
  await sheet.getByRole("button", { name: "Show 1 session" }).click();
  await expect(rows).toHaveCount(1);
  await rows.getByRole("button", { name: /Draft release notes/ }).click();
  await page.getByRole("button", { name: "Back to list" }).click();
  await expect(page.getByRole("button", { name: "Filter (1)" })).toBeVisible();
  await page.getByRole("button", { name: "Filter (1)" }).click();
  await sheet.getByRole("button", { name: "Clear" }).click();
  await sheet.getByRole("button", { name: "Close" }).click();
  await page.getByRole("combobox", { name: "Sort sessions" }).selectOption("oldest");
  await expect(rows).toHaveCount(4);
  await shot(page, "sessions");
});

test("searches the projects of a new session", async ({ page }) => {
  await page.goto(`${gateway.origin}/#pair=abcd-1234`);
  await page.getByRole("button", { name: "Pair" }).click();
  await page.getByRole("button", { name: "New session" }).click();
  const places = page.getByRole("list", { name: "Where to start" });
  await page.getByRole("searchbox", { name: "Search projects" }).fill("gard");
  await expect(places.getByRole("button")).toHaveText(["Free chat", /^garden-notes/]);
  await shot(page, "new-session");
  await page.getByRole("searchbox", { name: "Search projects" }).fill("nothing");
  await expect(page.getByText("No project matches.")).toBeVisible();
});

test("keeps the session tabs on screen while scrolling, and moves between them with the keyboard", async ({ page }) => {
  await open(page, /Tidy the demo README/);
  const chat = page.getByRole("tab", { name: "Chat", exact: true });
  await page.evaluate(() => { scrollTo(0, 0); });
  await expect(chat).toBeInViewport();
  await page.evaluate(() => { scrollTo(0, document.body.scrollHeight); });
  await expect(chat).toBeInViewport();
  await chat.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Terminal" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: "Insights" })).toBeInViewport();
  await expect(page.getByRole("region", { name: "Insights" })).toContainText("fixture-model");
  await shot(page, "insights");
});

test("shows a command in the terminal while it is typed, at the phone's width", async ({ page }) => {
  await open(page, /Tidy the demo README/);
  await pane(page, "Terminal");
  await page.getByRole("button", { name: "Open terminal" }).click();
  const output = page.getByLabel("Terminal output");
  await expect(output).toContainText("$");
  await page.getByRole("textbox", { name: "Command" }).fill("echo half typed");
  await expect(output).toContainText("$ echo half typed");
  expect(gateway.terminalInput()).toBe("");
  await page.getByRole("textbox", { name: "Command" }).fill("cat /Users/sample/workspace/sample-project/src/widgets/demo-widget.ts");
  await page.getByRole("button", { name: "Run" }).click();
  await expect(output).toContainText("ran: cat …/sample-project/src/widgets/demo-widget.ts");
  await page.getByRole("button", { name: "Full paths" }).click();
  await expect(output).toContainText("ran: cat /Users/sample/workspace/sample-project/src");
  await page.getByRole("button", { name: "Full paths" }).click();
  expect(await output.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const command = gateway.commands.find((entry) => entry.command.type === "terminal.open")!.command as { cols: number };
  expect(command.cols).toBeGreaterThanOrEqual(40);
  expect(command.cols).toBeLessThan(80);
  await shot(page, "terminal");
});

test("reads local changes, files and the plan", async ({ page }) => {
  await open(page, /Draft release notes/);
  await pane(page, "Code change");
  await expect(page.getByLabel("Changed files")).toContainText("demo-widget.ts");
  await expect(page.getByRole("region", { name: "Changes in src/widgets/demo-widget.ts" })).toContainText("const name = \"demo\";");
  await shot(page, "local-changes");
  await pane(page, "Files");
  const folder = page.getByRole("list", { name: "Folder" });
  await folder.getByRole("button", { name: "src/" }).click();
  await folder.getByRole("button", { name: "widgets/" }).click();
  await folder.getByRole("button", { name: "demo-widget.ts" }).click();
  await expect(page.getByLabel("File src/widgets/demo-widget.ts")).toContainText("return name;");
  await shot(page, "file");
  await page.getByRole("button", { name: "Folder" }).click();
  await page.getByRole("button", { name: "Up" }).click();
  await expect(folder.getByRole("button", { name: "widgets/" })).toBeVisible();
  await pane(page, "Plan");
  await expect(page.getByText("1 of 2 done")).toBeVisible();
  await page.getByRole("button", { name: "Show plan file" }).click();
  await expect(page.getByRole("heading", { name: "Plan", exact: true })).toBeVisible();
  await shot(page, "plan");
});

test("reviews a pull request: comments, labels, checks, and merges only after every confirmation", async ({ page }) => {
  await open(page, /Tidy the demo README/);
  await pane(page, "Code change");
  const pull = page.getByRole("region", { name: "Pull request 12" });
  await expect(pull.getByRole("heading", { name: /Rename the sample widget/ })).toBeVisible();
  await shot(page, "pr-description");
  await pull.getByRole("button", { name: /^Labels/ }).click();
  await page.getByRole("dialog", { name: "Labels" }).getByRole("checkbox", { name: "docs" }).click();
  await pull.getByRole("region", { name: "Review change" }).getByRole("button", { name: "Confirm" }).click();
  await expect(pull.getByRole("button", { name: "Labels: demo, docs" })).toBeVisible();
  await pull.getByRole("tab", { name: "Files 2" }).click();
  await pull.getByRole("button", { name: "Comment on line 2" }).click();
  await pull.getByRole("textbox", { name: "Comment" }).fill("Use the shared name.");
  await pull.getByRole("button", { name: "Review comment" }).click();
  await shot(page, "pr-files");
  await pull.getByRole("button", { name: "Confirm" }).click();
  await expect(pull.getByText(/Comment on .* line 2: done\./)).toBeVisible();
  await pull.getByRole("tab", { name: "Reviews" }).click();
  await expect(pull.getByRole("list", { name: "Pull request activity" })).toContainText("Use the shared name.");
  await shot(page, "pr-reviews");
  await pull.getByRole("tab", { name: "Checks 1 failing" }).click();
  await expect(pull.getByRole("link", { name: "CI / lint" })).toBeVisible();
  await pull.getByRole("button", { name: "Watch this commit" }).click();
  await pull.getByRole("button", { name: "Start watching" }).click();
  await expect(pull.getByText(/Watching aaaaaaa/)).toBeVisible();
  await shot(page, "pr-checks");
  await pull.getByRole("button", { name: "Stop watching" }).click();
  await expect(pull.getByRole("button", { name: "Watch this commit" })).toBeVisible();
  await pull.getByRole("button", { name: "Merge", exact: true }).click();
  await page.getByRole("dialog", { name: "Merge pull request" }).getByRole("button", { name: /Squash and merge/ }).click();
  const confirm = pull.getByRole("button", { name: "Confirm" });
  await expect(confirm).toBeDisabled();
  await shot(page, "pr-merge-review");
  await pull.getByRole("checkbox", { name: /I reviewed this exact commit/ }).check();
  await confirm.click();
  await expect(pull.getByText("Merged", { exact: true })).toBeVisible();
  await pull.getByRole("button", { name: "Delete branch" }).click();
  await pull.getByRole("button", { name: "Confirm" }).click();
  await expect(pull.getByRole("button", { name: "Delete branch" })).toHaveCount(0);
  expect(gateway.githubActions()).toEqual(["github.issue.labels", "github.review.comment", "github.ci.watch", "github.pr.merge", "github.branch.delete"]);
});

test("queues follow-ups and a tour of the pull request", async ({ page }) => {
  await open(page, /Tidy the demo README/);
  await pane(page, "Code change");
  const follow = page.getByRole("region", { name: "Follow-up" });
  await expect(follow.getByRole("button", { name: "Fix merge conflicts" })).toBeDisabled();
  await follow.getByRole("button", { name: "Fix CI" }).click();
  await expect(follow.getByText("\"Fix CI\" is queued in this session.")).toBeVisible();
  await page.getByRole("tab", { name: "Files 2" }).click();
  await page.getByRole("button", { name: "Tour" }).click();
  await page.getByRole("button", { name: "Write a tour" }).click();
  await expect(page.getByText("The tour is queued in this session.")).toBeVisible();
  expect(gateway.commands.map((entry) => (entry.command as { kind?: string }).kind)).toEqual(["fix-ci", "pr-tour"]);
});

test("pushes a new branch, then opens and links a pull request", async ({ page }) => {
  await open(page, /Draft release notes/);
  await pane(page, "Code change");
  await page.getByRole("tab", { name: "Open or link" }).click();
  await page.getByRole("button", { name: "New branch" }).click();
  await page.getByRole("button", { name: "Review push" }).click();
  await page.getByRole("checkbox", { name: "Push demo-rename to origin." }).check();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText(/demo-rename is on GitHub/)).toBeVisible();
  await shot(page, "pull-requests");
  await page.getByRole("button", { name: "New pull request" }).click();
  await page.getByLabel("Title").fill("Add release notes");
  await page.getByRole("button", { name: "Review pull request" }).click();
  await shot(page, "new-pull-request");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("tab", { name: "PR #21" })).toBeVisible();
  expect(gateway.githubActions()).toEqual(["git.push", "github.pr.create"]);
});

test("links a card and an issue, and starts a session from an issue", async ({ page }) => {
  await open(page, /Draft release notes/);
  await pane(page, "Work item");
  await page.getByRole("combobox", { name: "Kanban card" }).selectOption({ label: "#3 Rename the widget" });
  await expect(page.getByRole("article", { name: "Card 3" })).toContainText("Keep the old export.");
  await page.getByRole("button", { name: /The sample widget has an old name/ }).click();
  await page.getByRole("button", { name: "Link to this session" }).click();
  await expect(page.getByRole("region", { name: "Linked issue" })).toContainText("Please rename it.");
  await shot(page, "work-item");
  await page.getByRole("button", { name: "Start session from issue" }).click();
  await expect(page.getByRole("heading", { name: /Work on #7/ })).toBeVisible();
});

test("opens a side chat and goes back to its session", async ({ page }) => {
  await open(page, /Draft release notes/);
  await pane(page, "Side chat");
  await page.getByRole("button", { name: "New side chat" }).click();
  await expect(page.getByRole("heading", { name: /Side chat/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Side chat" })).toHaveCount(0);
  await page.getByRole("button", { name: "Back to list" }).click();
  await expect(page.getByRole("heading", { name: /Draft release notes/ })).toBeVisible();
});

test("names the computer and opens the Android shell's list of computers", async ({ page }) => {
  await page.addInitScript(() => {
    const opened: string[] = [];
    Object.assign(window, { opened, MoguriAndroid: { notificationsEnabled: () => false, enableNotifications: () => {}, disableNotifications: () => {}, computerName: () => "Home", openComputers: () => opened.push("list") } });
  });
  await page.goto(`${gateway.origin}/#pair=abcd-1234`);
  await page.getByRole("button", { name: "Pair" }).click();
  await expect(page.locator(".bar .status")).toHaveText("Home");
  await page.getByRole("button", { name: "Settings" }).click();
  const computer = page.getByRole("region", { name: "Computer" });
  await expect(computer.getByText("Home", { exact: true })).toBeVisible();
  await computer.getByRole("button", { name: "Switch computer" }).click();
  expect(await page.evaluate(() => (window as unknown as { opened: string[] }).opened)).toEqual(["list"]);
});
