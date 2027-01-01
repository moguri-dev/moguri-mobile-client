import { expect, test, type Page } from "@playwright/test";
import type { FakeGateway } from "../scripts/fake-gateway/server.ts";
import { expectTouchTargets, pairedPhone, shot } from "./support.ts";

let gateway: FakeGateway;
test.beforeEach(async ({ page }) => { gateway = await pairedPhone(page); });
test.afterEach(async () => { await gateway.close(); });
const box = (page: Page) => page.getByRole("textbox", { name: "Prompt" });
const turnOn = async (page: Page) => {
  await expect(page.getByRole("tab", { name: "One chat" })).toHaveCount(0);
  gateway.setOneChat(true);
  await page.getByRole("tab", { name: "One chat" }).click();
  await expect(box(page)).toBeVisible();
};

test("writes to the one chat with a file and a command, and answers the tasks it starts", async ({ page }) => {
  await turnOn(page);
  const asking = page.getByRole("article", { name: "Task Rename the sample widget" });
  await expect(asking).toContainText("Needs you, sample-project");
  await expect(asking).toContainText("Which file name should DemoWidget use?");
  await shot(page, "one-chat");

  await box(page).fill("/terminal");
  await expect(page.getByText("/terminal does not work in one chat.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await box(page).fill("/re");
  await page.getByRole("list", { name: "Commands" }).getByRole("button", { name: /^\/review/ }).click();
  await expect(box(page)).toHaveValue("/review ");
  await box(page).fill("/review the plan in this note");
  await page.getByLabel("Attach files").setInputFiles({ name: "plan.txt", mimeType: "text/plain", buffer: Buffer.from("generated plan\n") });
  await expect(page.getByRole("list", { name: "Attachments" })).toContainText("plan.txt");
  await shot(page, "one-chat-composer");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Finding the right project…")).toBeVisible();
  expect(gateway.deliveries.at(-1)).toMatchObject({ text: "/review the plan in this note", attachments: ["plan.txt"] });
  await expect(page.getByText("Attached: plan.txt")).toBeVisible();

  const id = gateway.routeOneChat("Review the plan"), task = page.getByRole("article", { name: "Task Review the plan" });
  await expect(task).toContainText("Working, garden-notes");
  await task.getByRole("button", { name: "Reply" }).click();
  await task.getByRole("textbox", { name: "Reply to Review the plan" }).fill("Check the dates too");
  await expectTouchTargets(task.locator("button"));
  await task.getByRole("button", { name: "Send reply" }).click();
  await expect(task.getByRole("textbox")).toHaveCount(0);
  expect(gateway.commands.at(-1)!.command).toMatchObject({ type: "queue.add", sessionId: id, text: "Check the dates too" });
  await task.getByRole("button", { name: "Wrong project" }).click();
  await expect(box(page)).toHaveValue('"Review the plan" was the wrong project. The right one is ');
  expect(gateway.commands.some(({ command }) => command.type === "session.stop" && command.sessionId === id)).toBe(true);
  await task.getByRole("button", { name: "Open chat" }).click();
  await expect(page.getByRole("heading", { name: /Review the plan/ })).toBeVisible();
});

test("lists one chat per project and the GitHub inbox, and leaves when the mode is turned off", async ({ page }) => {
  await turnOn(page);
  await page.getByRole("tab", { name: "Projects, 1 need you" }).click();
  await page.getByRole("button", { name: /sample-project/ }).click();
  await expect(page.getByRole("region", { name: "sample-project chat" }).getByRole("article", { name: /^Task/ })).toHaveCount(2);
  await shot(page, "one-chat-project");
  await page.getByRole("tab", { name: "GitHub" }).click();
  const inbox = page.getByRole("region", { name: "GitHub inbox" });
  await expect(inbox).toContainText("sample-owner/garden-notes#3, high");
  await expect(inbox.getByText("1 lists could not be read")).toHaveCount(0);
  await expect(inbox.getByText("1 list could not be read")).toBeVisible();
  await expectTouchTargets(inbox.locator("button, select"));
  await shot(page, "one-chat-github");
  await inbox.getByLabel("Show").selectOption("vulnerability");
  await expect(inbox.getByText("Tidy the demo README")).toHaveCount(0);
  await inbox.getByRole("button", { name: "Work on it" }).click();
  await expect(box(page)).toHaveValue(/^Work on Sample parser reads past its input \(https:/);
  gateway.setOneChat(false);
  await expect(page.getByRole("tab", { name: "One chat" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /Inbox/ })).toHaveAttribute("aria-selected", "true");
});
