import { ClientError, type Command, type HarnessLimit, type Snapshot } from "@moguri-dev/sdk";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../scripts/fake-gateway/fixtures.ts";
import type { PhoneClient } from "../src/gateway/client.ts";
import { ContinueAll, InterruptedNotice } from "../src/ui/Interrupted.tsx";
import { continueAllAtReset, continueAllText, limitChoice, limitStopped, resetTime } from "../src/ui/limits.ts";

const RESET = "2026-01-02T15:30:00.000Z";
const stubClient = () => ({ command: vi.fn(async (_command: Command) => ({})) });
const asClient = (client: ReturnType<typeof stubClient>) => client as unknown as PhoneClient;
/** The fixture profile with sessions stopped at a generated usage limit. */
function limited(limits: Record<string, Partial<HarnessLimit>>, continueAfterLimit?: boolean): Snapshot {
  const snapshot = fixtureSnapshot();
  for (const [id, limit] of Object.entries(limits)) {
    Object.assign(snapshot.sessions.find((entry) => entry.id === id)!, { status: "stopped", turnId: null, pendingApproval: null,
      interruption: { cause: "limit", turnId: "turn-l", queuedItemIds: [], at: "2026-01-02T10:00:00.000Z", limit: { harness: "claude-agent", resetsAt: RESET, resumeAt: RESET, ...limit } } });
  }
  if (continueAfterLimit !== undefined) Object.assign(snapshot.settings.values, { interactions: { continueAfterLimit } });
  return snapshot;
}
const show = (snapshot: Snapshot, id: string, client = stubClient()) => {
  const session = snapshot.sessions.find((entry) => entry.id === id)!;
  render(<InterruptedNotice client={asClient(client)} snapshot={snapshot} session={session} interruption={session.interruption!} />);
  return { client, notice: within(screen.getByRole("region", { name: "Usage limit" })) };
};
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("a chat's choice to continue when its limit resets", () => {
  it("follows the computer's setting until the chat says otherwise", () => {
    const limit = { harness: "claude-agent", resetsAt: RESET, resumeAt: RESET } as HarnessLimit;
    expect(limitChoice(limited({}), limit)).toEqual({ automatic: true, refusal: null, resetsAt: RESET, resumeAt: RESET });
    expect(limitChoice(limited({}, false), limit).automatic).toBe(false);
    expect(limitChoice(limited({}, false), { ...limit, automatic: true }).automatic).toBe(true);
    expect(limitChoice(limited({}), { ...limit, automatic: false }).automatic).toBe(false);
  });
  it("cannot be turned on for a limit that has no time to continue at, and says why", () => {
    const none = limitChoice(limited({}), { harness: "claude-agent", resetsAt: null, resumeAt: null } as HarnessLimit);
    expect(none).toMatchObject({ automatic: false, refusal: expect.stringContaining("reported no reset time") });
    expect(limitChoice(limited({}), { harness: "claude-agent", resetsAt: RESET, resumeAt: null } as HarnessLimit).refusal).toMatch(/cannot continue by itself/);
  });
  it("lists the chats a limit stopped and the ones that could still be turned on", () => {
    const snapshot = limited({ "session-done": { automatic: false }, "session-running": { automatic: true }, "session-approval": { resumeAt: null } });
    expect(limitStopped(snapshot).waiting.map((entry) => entry.id).sort()).toEqual(["session-approval", "session-done", "session-running"]);
    expect(limitStopped(snapshot).canContinue.map((entry) => entry.id)).toEqual(["session-done"]);
    expect(limitStopped(fixtureSnapshot())).toEqual({ waiting: [], canContinue: [] });
  });
  it("shows a time of today as a time and another day with its date", () => {
    expect(resetTime("2026-01-02T15:30:00", new Date("2026-01-02T09:00:00"))).toMatch(/^\d{1,2}[:.]\d{2}/);
    expect(resetTime("2026-01-05T15:30:00", new Date("2026-01-02T09:00:00"))).toMatch(/2026/);
  });
});

describe("continue all at reset", () => {
  it("sends one command per chat that can continue, skips the others with the reason and leaves alone what already continues", async () => {
    const snapshot = limited({ "session-done": { automatic: false }, "session-running": { automatic: true }, "session-approval": { resumeAt: null }, "session-question": { automatic: false } });
    const client = stubClient();
    client.command.mockImplementation(async (command) => { if ("sessionId" in command && command.sessionId === "session-question") throw new ClientError("limit_missing", "This chat is not waiting on a usage limit. Nothing was changed."); return {}; });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await continueAllAtReset(client, snapshot);
    expect(client.command.mock.calls.map(([command]) => command)).toEqual([
      { type: "session.limit.continue_at_reset", sessionId: "session-question", automatic: true }, { type: "session.limit.continue_at_reset", sessionId: "session-done", automatic: true }]);
    expect(result.changed).toEqual(["session-done"]);
    expect(result.skipped.map((entry) => entry.sessionId)).toEqual(["session-question", "session-approval"]);
    expect(continueAllText(result)).toMatch(/^1 chat will continue when the limit resets\. Rename the sample widget: This chat is not waiting on a usage limit\. Nothing was changed\. Run the fixture test suite: This limit cannot continue by itself/);
  });
  it("says so when nothing is left to change", () => {
    expect(continueAllText({ changed: [], skipped: [] })).toBe("Every chat that can continue at its reset already does.");
    expect(continueAllText({ changed: ["a", "b"], skipped: [] })).toBe("2 chats will continue when the limit resets.");
  });
  it("offers the button with the number of chats, and says what it did", async () => {
    const client = stubClient(), snapshot = limited({ "session-done": { automatic: false }, "session-running": { automatic: false } });
    render(<ContinueAll client={asClient(client)} snapshot={snapshot} />);
    await userEvent.click(screen.getByRole("button", { name: "Continue all at reset (2)" }));
    expect(client.command).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("status").textContent).toBe("2 chats will continue when the limit resets.");
  });
  it("shows nothing while no chat can be changed", () => {
    const { container } = render(<ContinueAll client={asClient(stubClient())} snapshot={limited({ "session-done": {} })} />);
    expect(container.textContent).toBe("");
  });
});

describe("the notice of a chat a usage limit stopped", () => {
  it("names the harness, says when the limit resets and that the chat continues by itself", () => {
    const { notice } = show(limited({ "session-done": {} }), "session-done");
    expect(notice.getByRole("heading", { name: "Claude Code usage limit" })).toBeTruthy();
    expect(notice.getByText(/^Stopped at the Claude Code usage limit\. Continues automatically at .+\. Continue asks the agent to check where it left off first\.$/)).toBeTruthy();
    const facts = within(notice.getByLabelText("Limit reset"));
    expect(facts.getByText("Resets").nextElementSibling?.querySelector("time")?.getAttribute("datetime")).toBe(RESET);
    expect((notice.getByRole("checkbox", { name: "Continue automatically at reset" }) as HTMLInputElement).checked).toBe(true);
    expect(notice.queryByRole("button", { name: /Continue all/ })).toBeNull();
  });
  it("turns this chat's own choice off and on with one command each", async () => {
    const { client, notice } = show(limited({ "session-done": {} }), "session-done");
    await userEvent.click(notice.getByRole("checkbox", { name: "Continue automatically at reset" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "session.limit.continue_at_reset", sessionId: "session-done", automatic: false });
    cleanup();
    const off = show(limited({ "session-done": { automatic: false } }), "session-done");
    const box = off.notice.getByRole("checkbox", { name: "Continue automatically at reset" }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    await userEvent.click(box);
    expect(off.client.command).toHaveBeenCalledExactlyOnceWith({ type: "session.limit.continue_at_reset", sessionId: "session-done", automatic: true });
    expect(off.notice.getByRole("button", { name: "Continue all at reset (1)" })).toBeTruthy();
  });
  it("cannot be chosen for a limit without a reset time, with the computer's reason", () => {
    const { notice } = show(limited({ "session-done": { resetsAt: null, resumeAt: null } }), "session-done");
    expect((notice.getByRole("checkbox", { name: "Continue automatically at reset" }) as HTMLInputElement).disabled).toBe(true);
    expect(notice.getByText("No reset time was reported")).toBeTruthy();
    expect(notice.getByText("Claude Code reported no reset time for this limit, so only you can continue this chat.")).toBeTruthy();
  });
  it("continues now, dismisses the reminder, and shows the computer's refusal", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { client, notice } = show(limited({ "session-done": {} }), "session-done");
    await userEvent.click(notice.getByRole("button", { name: "Continue" }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "session.continue", sessionId: "session-done" });
    await userEvent.click(notice.getByRole("button", { name: "Dismiss" }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "session.interruption.dismiss", sessionId: "session-done" });
    client.command.mockRejectedValueOnce(new ClientError("limit_not_resumable", "This limit cannot continue by itself: it needs more credit."));
    await userEvent.click(notice.getByRole("checkbox", { name: "Continue automatically at reset" }));
    expect(notice.getByRole("alert").textContent).toBe("This limit cannot continue by itself: it needs more credit.");
  });
});
