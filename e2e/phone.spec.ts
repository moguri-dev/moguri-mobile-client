import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { startFakeGateway, type FakeGateway } from "../scripts/fake-gateway/server.ts";

let gateway: FakeGateway;
test.beforeEach(async () => {
  gateway = await startFakeGateway({ pairingCode: "ABCD-1234", staticDir: fileURLToPath(new URL("../dist", import.meta.url)) });
});
test.afterEach(async () => { await gateway.close(); });

async function pair(page: import("@playwright/test").Page) {
  await page.goto(`${gateway.origin}/#pair=abcd-1234`);
  await expect(page.getByLabel("Pairing code")).toHaveValue("ABCD-1234");
  await page.getByLabel("Name for this phone").fill("E2E phone");
  await page.getByRole("button", { name: "Pair" }).click();
  await expect(page.getByRole("tab", { name: /Inbox/ })).toBeVisible();
}

test("pairs from the QR link and lists what needs you", async ({ page }) => {
  await pair(page);
  expect(new URL(page.url()).hash).toBe("");
  const inbox = page.getByRole("region", { name: "Inbox" });
  await expect(inbox.getByRole("button", { name: /Approval sample-project Run the fixture test suite/ })).toBeVisible();
  await expect(inbox.getByRole("button", { name: /Question sample-project Rename the sample widget/ })).toBeVisible();
  await page.getByRole("tab", { name: "Sessions" }).click();
  await expect(page.getByRole("list", { name: "Sessions" }).getByRole("listitem")).toHaveCount(4);
});

test("answers a question and an approval", async ({ page }) => {
  await pair(page);
  await page.getByRole("button", { name: /Rename the sample widget/ }).click();
  await page.getByLabel("demo-widget.ts").check();
  await page.getByRole("button", { name: "Send answer" }).click();
  await expect(page.getByRole("region", { name: "Questions" })).toHaveCount(0);
  await page.getByRole("button", { name: "Back to list" }).click();
  await page.getByRole("button", { name: /Run the fixture test suite/ }).click();
  await expect(page.getByText("npm test -- fixtures")).toBeVisible();
  await page.getByRole("button", { name: "Allow once" }).click();
  await expect(page.getByText("Allowed shell from E2E phone.")).toBeVisible();
  expect(gateway.commands.map((entry) => entry.command.type)).toEqual(["question.answer", "approval.respond"]);
});

test("steers, sends a queued prompt now and stops", async ({ page }) => {
  await pair(page);
  await page.getByRole("tab", { name: "Sessions" }).click();
  await page.getByRole("button", { name: /Draft release notes/ }).click();
  await page.getByRole("textbox", { name: "Prompt" }).fill("Keep it under 100 words.");
  await page.getByRole("button", { name: "Steer" }).click();
  await expect(page.getByLabel("Conversation").getByText("Keep it under 100 words.")).toBeVisible();
  await page.getByRole("button", { name: "Send now" }).click();
  await expect(page.getByLabel("Conversation").getByText("Also mention the new icon.")).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByText("Session stopped")).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
});

for (const { choice, projectId } of [{ choice: "sample-project", projectId: "project-sample" }, { choice: "Free chat", projectId: null }]) {
  test(`starts a new session: ${choice}`, async ({ page }) => {
    await pair(page);
    await page.getByRole("button", { name: "New session" }).click();
    await page.getByRole("list", { name: "Where to start" }).getByRole("button", { name: choice }).click();
    await expect(page.getByRole("heading", { name: projectId ? "sample-project New session" : "New session", exact: true })).toBeVisible();
    await page.getByRole("textbox", { name: "Prompt" }).fill("Plan the demo.");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByLabel("Conversation").getByText("Plan the demo.")).toBeVisible();
    expect(gateway.commands[0]?.command).toEqual({ type: "session.create", projectId });
    await page.getByRole("button", { name: "Back to list" }).click();
    await expect(page.getByRole("tab", { name: /Inbox/ })).toBeVisible();
  });
}

test("renders Markdown and links, and folds tool calls into steps", async ({ page }) => {
  await pair(page);
  await page.getByRole("tab", { name: "Sessions" }).click();
  await page.getByRole("button", { name: /Tidy the demo README/ }).click();
  const conversation = page.getByLabel("Conversation");
  await expect(conversation.getByRole("heading", { name: "Done" })).toBeVisible();
  await expect(conversation.getByRole("cell", { name: "Setup" })).toBeVisible();
  const guide = conversation.getByRole("link", { name: "the sample guide" });
  await expect(guide).toHaveAttribute("href", "https://example.com/guide");
  await expect(guide).toHaveAttribute("rel", "noopener noreferrer");
  await expect(conversation.getByRole("link", { name: "https://example.com/plain" })).toBeVisible();
  await expect(conversation.getByRole("link", { name: "the file" })).toHaveCount(0);
  await expect(conversation.locator("b, img")).toHaveCount(0);
  await expect(conversation.getByText("bash")).toHaveCount(0);
  await conversation.getByText("2 steps").click();
  await expect(conversation.getByText("npm run lint")).toBeVisible();
  await expect(conversation.getByText("42 README.md")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

async function openTidySession(page: import("@playwright/test").Page) {
  await pair(page);
  await page.getByRole("tab", { name: "Sessions" }).click();
  await page.getByRole("button", { name: /Tidy the demo README/ }).click();
  return page.getByLabel("Conversation");
}

test("copies prompts, replies and code blocks", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: gateway.origin });
  const conversation = await openTidySession(page);
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const reply = conversation.getByRole("listitem").filter({ hasText: "The README is tidier." });
  await reply.getByRole("button", { name: "Copy message" }).click();
  await expect(reply.getByRole("button", { name: "Copy message: copied" })).toBeVisible();
  expect(await clipboard()).toContain("## Done\n\nThe README is tidier. See [the sample guide](https://example.com/guide)");
  await reply.getByRole("button", { name: "Copy code" }).click();
  expect(await clipboard()).toBe("npm run demo");
  await expect(reply.getByRole("button", { name: "Copy message", exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: "Prompt" }).fill("Check the links too.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const prompt = conversation.getByRole("listitem").filter({ hasText: "Check the links too." });
  await prompt.getByRole("button", { name: "Copy prompt" }).click();
  expect(await clipboard()).toBe("Check the links too.");
});

test("copies without the clipboard API, and says so when the browser refuses", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "clipboard", { get: () => undefined });
    const copied: string[] = [];
    Object.assign(window, { copied });
    document.execCommand = (command: string) => {
      const field = document.activeElement;
      if (command !== "copy" || !(field instanceof HTMLTextAreaElement) || (window as unknown as { refuse?: boolean }).refuse) return false;
      copied.push(field.value.slice(field.selectionStart, field.selectionEnd));
      return true;
    };
  });
  const conversation = await openTidySession(page);
  await conversation.getByRole("button", { name: "Copy code" }).click();
  await expect(conversation.getByRole("button", { name: "Copy code: copied" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toEqual(["npm run demo"]);
  await page.evaluate(() => Object.assign(window, { refuse: true }));
  await conversation.getByRole("button", { name: "Copy message" }).last().click();
  await expect(conversation.getByRole("alert")).toHaveText("Copying is not available here. Select the text and copy it instead.");
  expect(await page.evaluate(() => document.querySelectorAll("body > textarea").length)).toBe(0);
});

test("queues a prompt while snapshots are slow", async ({ page }) => {
  await pair(page);
  await page.getByRole("tab", { name: "Sessions" }).click();
  await page.getByRole("button", { name: /Draft release notes/ }).click();
  const release = gateway.holdSnapshots();
  try {
    await page.getByRole("textbox", { name: "Prompt" }).fill("Then update the changelog.");
    await page.getByRole("button", { name: "Queue", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Prompt" })).toHaveValue("");
    await expect(page.getByText("Sending…")).toHaveCount(0);
    await expect(page.getByRole("alert")).toHaveCount(0);
  } finally { release(); }
  await expect(page.getByRole("region", { name: "Queued prompts" }).getByText("Then update the changelog.")).toBeVisible();
});

async function openQueue(page: import("@playwright/test").Page, extra: string) {
  await pair(page);
  await page.getByRole("tab", { name: "Sessions" }).click();
  await page.getByRole("button", { name: /Draft release notes/ }).click();
  await page.getByRole("textbox", { name: "Prompt", exact: true }).fill(extra);
  await page.getByRole("button", { name: "Queue", exact: true }).click();
  const items = page.getByRole("region", { name: "Queued prompts" }).getByRole("listitem");
  await expect(items).toHaveCount(2);
  return items;
}

test("edits, copies and moves queued prompts", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: gateway.origin });
  const items = await openQueue(page, "Second prompt");
  await expect(items.first().getByRole("button", { name: "Move up" })).toBeDisabled();
  await items.nth(1).getByRole("button", { name: "Move up" }).click();
  await expect(items.first()).toContainText("Second prompt");
  await items.first().getByRole("button", { name: "Edit" }).click();
  await page.getByRole("textbox", { name: "Edit queued prompt" }).fill("Second prompt, edited\nwith two lines");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(items.first()).toContainText("Second prompt, edited");
  await items.first().getByRole("button", { name: "Copy" }).click();
  await expect(items.first().getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Second prompt, edited\nwith two lines");
  expect(gateway.snapshot().sessions.find((session) => session.id === "session-running")!.queue.map((item) => item.text))
    .toEqual(["Second prompt, edited\nwith two lines", "Also mention the new icon."]);
});

test("deletes a queued prompt only after confirming", async ({ page }) => {
  const items = await openQueue(page, "Second prompt");
  const queued = () => gateway.snapshot().sessions.find((session) => session.id === "session-running")!.queue.map((item) => item.text);
  page.once("dialog", (dialog) => { expect(dialog.message()).toContain("Second prompt"); void dialog.dismiss(); });
  await items.nth(1).getByRole("button", { name: "Delete" }).click();
  await expect(items).toHaveCount(2);
  page.once("dialog", (dialog) => void dialog.accept());
  await items.nth(1).getByRole("button", { name: "Delete" }).click();
  await expect(items).toHaveCount(1);
  expect(queued()).toEqual(["Also mention the new icon."]);
  page.once("dialog", (dialog) => void dialog.accept());
  await items.first().getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("region", { name: "Queued prompts" })).toHaveCount(0);
  expect(gateway.commands.filter((entry) => entry.command.type === "queue.remove")).toHaveLength(2);
});

test("keeps long queued prompts inside their box", async ({ page }) => {
  const items = await openQueue(page, `${"unbroken".repeat(60)} ${"many words ".repeat(120)}`);
  const card = (await page.getByRole("region", { name: "Queued prompts" }).boundingBox())!;
  for (const element of [...await items.locator("p").all(), ...await items.getByRole("button").all()]) {
    const box = (await element.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(card.x);
    expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width);
    expect(await element.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("keeps edited text when the queued prompt is sent meanwhile or the edit is refused", async ({ page }) => {
  const items = await openQueue(page, "Second prompt");
  const message = "A paired phone cannot send \"queue.edit\". Use Moguri on your computer for that.";
  await page.route("**/phone/v1/commands", (route) => route.request().postData()?.includes("\"queue.edit\"")
    ? route.fulfill({ status: 403, json: { error: { code: "phone_scope", message } } }) : route.continue());
  await items.first().getByRole("button", { name: "Edit" }).click();
  const editor = page.getByRole("textbox", { name: "Edit queued prompt" });
  await editor.fill("My better text");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert")).toHaveText(message);
  await expect(editor).toHaveValue("My better text");
  gateway.claimQueued("session-running");
  await expect(page.getByText("This prompt was sent or removed while you edited it.")).toBeVisible();
  await expect(page.getByText("My better text")).toBeVisible();
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(page.getByText("My better text")).toHaveCount(0);
});

test("keeps the project list open and explains why when Moguri refuses a new session", async ({ page }) => {
  await pair(page);
  const message = "A paired phone cannot send \"session.create\". Use Moguri on your computer for that.";
  await page.route("**/phone/v1/commands", (route) => route.fulfill({ status: 403, json: { error: { code: "phone_scope", message } } }));
  await page.getByRole("button", { name: "New session" }).click();
  await page.getByRole("button", { name: "Free chat" }).click();
  await expect(page.getByRole("alert")).toHaveText(message);
  await expect(page.getByRole("button", { name: "Free chat" })).toBeEnabled();
});

test("returns to pairing when Moguri revokes the phone mid-stream", async ({ page }) => {
  await pair(page);
  gateway.revoke(gateway.devices()[0]!.id);
  await expect(page.getByRole("heading", { name: "Pair this phone with Moguri" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("unpaired");
  expect(await page.evaluate(() => localStorage.getItem("moguri.phone.credential.v1"))).toBeNull();
});

for (const [code, status] of [["device_unknown", 401], ["device_identity", 403]] as const) {
  test(`keeps the pairing when the phone is refused with ${code}, and connects again without a code`, async ({ page }) => {
    await pair(page);
    await page.route("**/phone/v1/snapshot", (route) => route.fulfill({ status, json: { error: { code, message: "Refused by the fixture." } } }));
    await page.reload();
    await expect(page.getByRole("status")).toContainText("Refused by the fixture.");
    expect(await page.evaluate(() => localStorage.getItem("moguri.phone.credential.v1"))).not.toBeNull();

    await page.unroute("**/phone/v1/snapshot");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("tab", { name: /Inbox/ })).toBeVisible();
  });
}

test("unpairs from the phone", async ({ page }) => {
  await pair(page);
  await page.getByRole("button", { name: "Settings" }).click();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Unpair" }).click();
  await expect(page.getByText("This phone was unpaired.")).toBeVisible();
  expect(gateway.devices()[0]?.revoked).toBe(true);
});

test("opens the session's terminal, runs a command and reads the agent's commands", async ({ page }) => {
  await openTidySession(page);
  await page.getByRole("tab", { name: "Terminal" }).click();
  await page.getByRole("button", { name: "Open terminal" }).click();
  const output = page.getByLabel("Terminal output");
  await expect(output).toContainText("fixture $");
  await page.getByRole("textbox", { name: "Command" }).fill("echo generated");
  await page.getByRole("button", { name: "Run" }).click();
  await expect(output).toContainText("ran: echo generated");
  await expect(page.getByRole("textbox", { name: "Command" })).toHaveValue("");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("button", { name: "Open terminal" })).toBeVisible();
  expect(gateway.commands.map((entry) => entry.command.type)).toEqual(["terminal.open", "terminal.close"]);
  await page.getByRole("tab", { name: "Agent commands" }).click();
  const commands = page.getByRole("region", { name: "Agent commands" });
  await commands.getByText("wc -l README.md").click();
  await expect(commands.getByText("12 README.md")).toBeVisible();
});

test("turns notifications on and off through the Android shell, and opens the session a notification names", async ({ page }) => {
  await page.addInitScript(() => {
    const calls: string[] = [];
    let enabled = false;
    Object.assign(window, { bridgeCalls: calls, MoguriAndroid: {
      notificationsEnabled: () => enabled,
      enableNotifications: (origin: string, token: string, profileId: string, protocolVersion: number) => { enabled = true; calls.push(`on ${origin} ${token.length >= 32} ${profileId} ${protocolVersion > 0}`); },
      disableNotifications: () => { enabled = false; calls.push("off"); },
    } });
  });
  await pair(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Turn on notifications" }).click();
  await page.getByRole("button", { name: "Notifications on" }).click();
  await expect(page.getByRole("button", { name: "Turn on notifications" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { bridgeCalls: string[] }).bridgeCalls)).toEqual([`on ${gateway.origin} true fixture-profile true`, "off"]);
  await page.evaluate(() => { location.hash = "#session=session-done"; });
  await expect(page.getByRole("heading", { name: /Tidy the demo README/ })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
});
