import type { Snapshot } from "@moguri-dev/sdk";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot, longChat } from "../scripts/fake-gateway/fixtures.ts";
import type { PhoneClient } from "../src/gateway/client.ts";
import { ChatJumps, TurnsSheet } from "../src/ui/ChatNavigation.tsx";
import { chatTurns } from "../src/ui/chat-scroll.ts";
import { SessionScreen } from "../src/ui/SessionScreen.tsx";

const ORIGIN = "https://generated-laptop.example.ts.net", DEVICE = "device-generated";
/** The fixture profile with a generated chat in a session that is only read, so no composer talks to a computer. */
function withChat(turns: number) {
  const base = fixtureSnapshot(), session = { ...base.sessions.find((entry) => entry.id === "session-done")!, messages: longChat(turns), readOnly: true };
  return { snapshot: { ...base, sessions: base.sessions.map((entry) => entry.id === session.id ? session : entry) } as Snapshot, session };
}
const openScreen = (turns: number) => {
  const { snapshot, session } = withChat(turns);
  render(<SessionScreen client={{} as PhoneClient} origin={ORIGIN} deviceId={DEVICE} snapshot={snapshot} session={session} onBack={() => {}} onOpenSession={() => {}} onActions={() => {}} />);
};

// jsdom has no modal dialogs and lays nothing out: every prompt sits at the top of the page, which never scrolls.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.open = false; };
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});
afterEach(() => { cleanup(); sessionStorage.clear(); });

describe("Turns", () => {
  it("lists every prompt with its number, text and time, and marks the one at the top of the screen", async () => {
    const { snapshot, session } = withChat(3), turns = chatTurns(snapshot, session), onChoose = vi.fn(), onClose = vi.fn();
    render(<TurnsSheet turns={turns} current={turns[1]!.id} onChoose={onChoose} onClose={onClose} />);
    const rows = within(screen.getByRole("dialog", { name: "Turns" })).getAllByRole("listitem").map((row) => within(row).getByRole("button"));
    expect(rows.map((row) => row.querySelector(".turn-number")?.textContent)).toEqual(["1", "2", "3"]);
    expect(rows.map((row) => row.querySelector(".turn-preview")?.textContent)).toEqual([1, 2, 3].map((turn) => `Generated prompt ${turn}: what grows in sample bed ${turn}?`));
    expect(rows.map((row) => row.querySelector("time")?.dateTime)).toEqual(turns.map((turn) => turn.timestamp));
    expect(rows.map((row) => row.getAttribute("aria-current"))).toEqual([null, "location", null]);
    await userEvent.click(rows[2]!);
    expect(onChoose).toHaveBeenCalledWith(turns[2]);
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
  it("opens from the session's header on the chat tab, marks one turn and closes on a choice", async () => {
    openScreen(3);
    expect(screen.getAllByRole("listitem").filter((item) => item.dataset.conversationAnchor)).toHaveLength(3);
    await userEvent.click(screen.getByRole("button", { name: "Turns" }));
    const sheet = within(screen.getByRole("dialog", { name: "Turns" }));
    expect(sheet.getAllByRole("listitem")).toHaveLength(3);
    expect(sheet.getAllByRole("button").filter((button) => button.getAttribute("aria-current") === "location")).toHaveLength(1);
    await userEvent.click(sheet.getByRole("button", { name: /Generated prompt 2:/ }));
    expect(screen.queryByRole("dialog", { name: "Turns" })).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "Plan" }));
    expect(screen.queryByRole("button", { name: "Turns" })).toBeNull();
  });
  it("is not offered for a chat with fewer than two prompts", () => {
    openScreen(1);
    expect(screen.queryByRole("button", { name: "Turns" })).toBeNull();
  });
  it("shows a prompt from before the recent messages once it is chosen", async () => {
    openScreen(40);
    const prompts = () => screen.getAllByRole("listitem").filter((item) => item.dataset.conversationAnchor).length;
    expect(prompts()).toBe(30);
    expect(screen.getByRole("button", { name: "Show earlier messages" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Turns" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Turns" })).getByRole("button", { name: /Generated prompt 4:/ }));
    expect(prompts()).toBe(37);
    expect(screen.getByText("Generated prompt 4: what grows in sample bed 4?")).toBeTruthy();
  });
});

describe("the jump buttons of a chat", () => {
  const show = (chat: { away: boolean; atTop: boolean; unseen: boolean }) => {
    const toFirst = vi.fn(), toLatest = vi.fn();
    render(<ChatJumps chat={{ ...chat, toFirst, toLatest }} />);
    return { toFirst, toLatest };
  };
  it("are not shown at the end of a chat that starts on the screen", () => {
    show({ away: false, atTop: true, unseen: false });
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("go to the first prompt and back to the latest message", async () => {
    const { toFirst, toLatest } = show({ away: true, atTop: false, unseen: false });
    await userEvent.click(screen.getByRole("button", { name: "Go to first prompt" }));
    await userEvent.click(screen.getByRole("button", { name: "Go to latest message" }));
    expect(toFirst).toHaveBeenCalledOnce();
    expect(toLatest).toHaveBeenCalledOnce();
  });
  it("say so in words when messages arrived since the reader left the end", async () => {
    const { toLatest } = show({ away: true, atTop: true, unseen: true });
    const button = screen.getByRole("button", { name: "Go to new messages" });
    expect(button.textContent?.trim()).toBe("New messages");
    expect(screen.queryByRole("button", { name: "Go to latest message" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Go to first prompt" })).toBeNull();
    await userEvent.click(button);
    expect(toLatest).toHaveBeenCalledOnce();
  });
});
