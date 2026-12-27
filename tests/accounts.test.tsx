import { ClientError, claudeAgentModelInfo, type Command, type Snapshot } from "@moguri-dev/sdk";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ACCOUNT_WORK, fixtureAccounts } from "../scripts/fake-gateway/accounts.ts";
import { fixtureSnapshot } from "../scripts/fake-gateway/fixtures.ts";
import type { PhoneClient } from "../src/gateway/client.ts";
import { assertPhoneCommand, PhoneScopeError } from "../src/gateway/scope.ts";
import { accountGroups, Accounts, freshness } from "../src/ui/Accounts.tsx";
import { InterruptedNotice } from "../src/ui/Interrupted.tsx";
import { continueAllAtReset } from "../src/ui/limits.ts";

const NOW = Date.parse("2026-01-02T10:00:00.000Z");
/** The fixture profile with the generated accounts, a Claude Code agent model and one chat stopped at that agent's limit. */
function limited(): Snapshot {
  const snapshot = fixtureSnapshot(), agent = claudeAgentModelInfo("sonnet");
  Object.assign(snapshot, fixtureAccounts());
  snapshot.provider.models.push(agent, claudeAgentModelInfo("opus"));
  const reset = new Date(Date.now() + 2 * 3_600_000).toISOString();
  Object.assign(snapshot.sessions.find((entry) => entry.id === "session-done")!, { status: "stopped", turnId: null, controls: { ...snapshot.sessions[0]!.controls, modelId: agent.id },
    interruption: { cause: "limit", turnId: "turn-l", queuedItemIds: [], at: "2026-01-02T10:00:00.000Z", limit: { harness: "claude-agent", resetsAt: reset, resumeAt: reset } } });
  return snapshot;
}
const stubClient = () => ({ command: vi.fn(async (_command: Command) => ({})) });
function show(snapshot = limited(), client = stubClient()) {
  const session = snapshot.sessions.find((entry) => entry.id === "session-done")!;
  render(<InterruptedNotice client={client as unknown as PhoneClient} snapshot={snapshot} session={session} interruption={session.interruption!} />);
  return { client, other: within(screen.getByRole("region", { name: "Continue on something else" })) };
}
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.open = false; };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("the phone's scope for accounts", () => {
  it("continues a stopped chat on an offered account or model, with no other field", () => {
    expect(() => assertPhoneCommand({ type: "session.limit.switch", sessionId: "s", alternative: { kind: "account", accountId: "a" } })).not.toThrow();
    expect(() => assertPhoneCommand({ type: "session.limit.switch", sessionId: "s", alternative: { kind: "model", modelId: "m" } })).not.toThrow();
    expect(() => assertPhoneCommand({ type: "session.limit.switch", sessionId: "s", alternative: { kind: "account", accountId: "a" }, automatic: true })).toThrow(PhoneScopeError);
  });
  it("never adds, renames, removes, selects or refreshes an account", () => {
    for (const type of ["harness.account.add", "harness.account.rename", "harness.account.remove", "harness.account.select", "harness.account.refresh", "plan.usage.refresh"])
      expect(() => assertPhoneCommand({ type, harness: "claude-agent", accountId: "a", label: "Generated", expectedRevision: 1 })).toThrow(PhoneScopeError);
  });
});

describe("how old a usage value is", () => {
  it("says the age and how the value was read, and that nothing was read", () => {
    expect(freshness("2026-01-02T09:59:50.000Z", "turn", NOW)).toBe("Read just now, reported during a turn");
    expect(freshness("2026-01-02T09:45:00.000Z", "refresh", NOW)).toBe("Read 15 min ago, read on a refresh");
    expect(freshness("2026-01-02T07:00:00.000Z", null, NOW)).toBe("Read 3 h ago");
    expect(freshness("2025-12-30T10:00:00.000Z", undefined, NOW)).toBe("Read 3 days ago");
    expect(freshness(null, "turn", NOW)).toBe("Not read yet");
  });
});

describe("the accounts list", () => {
  it("groups the accounts by harness, each with its own usage, source and freshness", () => {
    const groups = accountGroups(limited(), NOW);
    expect(groups.map((group) => [group.name, group.rows.map((row) => row.label)])).toEqual([["Claude", ["Personal (max)", "Work (max)", "Spare (pro)", "Old"]], ["Codex", ["Default (plus)"]]]);
    const work = groups[0]!.rows[1]!;
    expect(work).toMatchObject({ source: "Reported by Claude Code during a turn.", checkedAt: "2026-01-02T09:45:00.000Z" });
    expect(work.usage?.windows[0]?.usedPercent).toBe(42);
    expect(groups[0]!.rows[3]).toMatchObject({ usage: null, summary: "Not signed in", checkedAt: null });
  });
  it("shows which account is selected, each one's usage with its age, and who is not signed in", () => {
    render(<Accounts snapshot={limited()} />);
    const claude = within(screen.getByRole("region", { name: "Claude accounts" })), items = claude.getAllByRole("listitem");
    expect(items).toHaveLength(4);
    expect(within(items[0]!).getByText("Selected")).toBeTruthy();
    expect(within(items[1]!).queryByText("Selected")).toBeNull();
    expect(within(within(items[1]!).getByLabelText("Usage of Work (max)")).getByText(/42%/)).toBeTruthy();
    expect(within(items[1]!).getByText(/^Reported by Claude Code during a turn\. Read .+, reported during a turn\.$/)).toBeTruthy();
    expect(within(items[3]!).getByText("Not signed in", { selector: ".badge" })).toBeTruthy();
    expect(within(items[3]!).getByText("Claude Code reports no sign-in in this account's folder.")).toBeTruthy();
    expect(within(items[3]!).getByText("Not read yet.")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Codex accounts" })).getByText(/^Read from Codex without a model call\. Read .+, read on a refresh\.$/)).toBeTruthy();
  });
  it("has no control at all, and says where accounts are managed", () => {
    render(<Accounts snapshot={limited()} />);
    const section = within(screen.getByRole("region", { name: "Accounts" }));
    expect(section.queryAllByRole("button")).toEqual([]);
    expect(section.queryAllByRole("checkbox")).toEqual([]);
    expect(section.getByText(/Accounts are added, signed in, selected and refreshed in Moguri on your computer\./)).toBeTruthy();
  });
  it("gives a harness's own reason when it has one account", () => {
    const snapshot = limited();
    snapshot.harnessAccounts!.harnesses[1] = { ...snapshot.harnessAccounts!.harnesses[1]!, multiple: false, reason: "Generated reason: this agent keeps one sign-in." };
    render(<Accounts snapshot={snapshot} />);
    expect(within(screen.getByRole("region", { name: "Codex accounts" })).getByText("Generated reason: this agent keeps one sign-in.")).toBeTruthy();
  });
  it("says so while offline and for a computer that lists no accounts", () => {
    render(<Accounts snapshot={null} />);
    expect(screen.getByText("This needs your computer. It shows here once your computer answers.")).toBeTruthy();
    cleanup();
    render(<Accounts snapshot={fixtureSnapshot()} />);
    expect(screen.getByText("Your computer's Moguri is too old to list accounts.")).toBeTruthy();
  });
});

describe("what a limit-stopped chat can continue on", () => {
  it("offers the free account and gives the reason for every other one", () => {
    const { other } = show(), accounts = within(other.getByRole("list", { name: "Other Claude Code accounts" }));
    expect(accounts.getAllByRole("button").map((button) => button.querySelector(".title")?.textContent)).toEqual(["Work (max)"]);
    expect(accounts.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Personal (max) This is the account that reached its limit.", expect.stringMatching(/^Work \(max\)Read /), expect.stringMatching(/^Spare \(pro\) It has reached its own limit, which resets at /), "Old It is not signed in."]);
  });
  it("offers other models, but none on the account that reached its limit", () => {
    const { other } = show(), models = within(other.getByRole("list", { name: "Other models" }));
    const names = models.getAllByRole("button").map((button) => button.textContent);
    expect(names).toContain("Fixture Model");
    expect(names).not.toContain(claudeAgentModelInfo("opus").name);
    expect(other.getByText(/not offered, for example .+: It uses the same Claude Code account, whose limit was reached\./)).toBeTruthy();
  });
  it("sends nothing on a tap, asks first with what changes, and switches the account only on its button", async () => {
    const { client, other } = show();
    await userEvent.click(other.getByRole("button", { name: /^Work \(max\)/ }));
    const sheet = within(screen.getByRole("dialog", { name: "Continue on Work (max)?" }));
    expect(sheet.getByText(/selects that account for every new Claude Code turn in this profile/)).toBeTruthy();
    expect(document.activeElement).toBe(sheet.getByRole("button", { name: "Cancel" }));
    expect(client.command).not.toHaveBeenCalled();
    await userEvent.click(sheet.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(client.command).not.toHaveBeenCalled();
    await userEvent.click(other.getByRole("button", { name: /^Work \(max\)/ }));
    await userEvent.click(screen.getByRole("button", { name: "Continue on Work (max)" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "session.limit.switch", sessionId: "session-done", alternative: { kind: "account", accountId: ACCOUNT_WORK } });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("switches the chat's model without selecting an account", async () => {
    const { client, other } = show();
    await userEvent.click(within(other.getByRole("list", { name: "Other models" })).getByRole("button", { name: "Fixture Model" }));
    expect(screen.getByText("This changes this chat's model to Fixture Model and continues. No account is selected.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Continue on Fixture Model" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "session.limit.switch", sessionId: "session-done", alternative: { kind: "model", modelId: "fixture-model" } });
  });
  it("keeps the question open with the computer's reason when the switch is refused", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { client, other } = show();
    client.command.mockRejectedValueOnce(new ClientError("limit_alternative_refused", "Work (max) cannot continue this chat. It has reached its own limit. Nothing was changed."));
    await userEvent.click(other.getByRole("button", { name: /^Work \(max\)/ }));
    await userEvent.click(screen.getByRole("button", { name: "Continue on Work (max)" }));
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toBe("Work (max) cannot continue this chat. It has reached its own limit. Nothing was changed.");
  });
  it("never switches from continue at reset or continue all", async () => {
    const snapshot = limited(), client = stubClient();
    Object.assign(snapshot.settings.values, { interactions: { continueAfterLimit: false } });
    show(snapshot, client);
    await userEvent.click(screen.getByRole("checkbox", { name: "Continue automatically at reset" }));
    await continueAllAtReset(client, snapshot);
    expect(client.command.mock.calls.map(([command]) => command.type)).toEqual(["session.limit.continue_at_reset", "session.limit.continue_at_reset"]);
  });
  it("says why there is no other account, and shows nothing for a computer without accounts", () => {
    const snapshot = limited();
    snapshot.harnessAccounts!.harnesses[0]!.accounts.splice(1);
    const { other } = show(snapshot);
    expect(other.getByText("Add another Claude Code account to offer it here.")).toBeTruthy();
    cleanup();
    const old = limited();
    delete old.harnessAccounts;
    const session = old.sessions.find((entry) => entry.id === "session-done")!;
    render(<InterruptedNotice client={stubClient() as unknown as PhoneClient} snapshot={old} session={session} interruption={session.interruption!} />);
    expect(screen.queryByRole("region", { name: "Continue on something else" })).toBeNull();
  });
});
