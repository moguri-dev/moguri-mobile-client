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
  await expect(inbox.getByRole("button", { name: /Approval Run the fixture test suite/ })).toBeVisible();
  await expect(inbox.getByRole("button", { name: /Question Rename the sample widget/ })).toBeVisible();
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

test("returns to pairing when Moguri revokes the phone mid-stream", async ({ page }) => {
  await pair(page);
  gateway.revoke(gateway.devices()[0]!.id);
  await expect(page.getByRole("heading", { name: "Pair this phone with Moguri" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("unpaired");
  expect(await page.evaluate(() => localStorage.getItem("moguri.phone.credential.v1"))).toBeNull();
});

test("unpairs from the phone", async ({ page }) => {
  await pair(page);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Unpair" }).click();
  await expect(page.getByText("This phone was unpaired.")).toBeVisible();
  expect(gateway.devices()[0]?.revoked).toBe(true);
});
