import { ClientError, type Command, type Snapshot } from "@moguri-dev/sdk";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot, session as fixtureSession } from "../scripts/fake-gateway/fixtures.ts";
import type { PhoneClient } from "../src/gateway/client.ts";
import { NO_FILTERS, type SessionFilters } from "../src/ui/model.ts";
import { useSessionActions } from "../src/ui/SessionActions.tsx";
import { SessionList } from "../src/ui/SessionList.tsx";
import { SessionScreen } from "../src/ui/SessionScreen.tsx";

const ORIGIN = "https://generated-laptop.example.ts.net", DEVICE = "device-generated";
const stubClient = () => ({ command: vi.fn(async (_command: Command) => ({})), refreshNow: vi.fn(async () => {}) });
const asClient = (client: ReturnType<typeof stubClient>) => client as unknown as PhoneClient;

function Actions({ client, snapshot, sessionId, onGone }: { client: PhoneClient; snapshot: Snapshot; sessionId: string; onGone: (ids: string[]) => void }) {
  const actions = useSessionActions({ client, snapshot, onGone });
  return <><button type="button" onClick={() => actions.open({ id: sessionId })}>Open actions</button>{actions.sheets}{actions.notice}</>;
}
async function openActions(sessionId: string, snapshot: Snapshot = fixtureSnapshot()) {
  const client = stubClient(), onGone = vi.fn();
  render(<Actions client={asClient(client)} snapshot={snapshot} sessionId={sessionId} onGone={onGone} />);
  await userEvent.click(screen.getByRole("button", { name: "Open actions" }));
  return { client, onGone, menu: within(screen.getByRole("dialog", { name: "Session actions" })) };
}
const archived = (snapshot: Snapshot, id: string) => { Object.assign(snapshot.sessions.find((entry) => entry.id === id)!, { status: "archived", archivedAt: "2026-01-02T10:00:00.000Z" }); return snapshot; };

// jsdom has no modal dialogs and lays nothing out.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.open = false; };
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});
afterEach(() => { cleanup(); sessionStorage.clear(); vi.restoreAllMocks(); });

describe("a session's actions", () => {
  it("names the session and offers Archive and Delete, with the desktop's icons", async () => {
    const { menu } = await openActions("session-done");
    expect(menu.getByText("Tidy the demo README")).toBeTruthy();
    expect(menu.getAllByRole("button").map((button) => button.textContent?.trim())).toEqual(["", "Archive", "Delete"]);
    expect(menu.getByRole("button", { name: "Archive" }).querySelector("[data-icon]")?.getAttribute("data-icon")).toBe("Down");
    expect(menu.getByRole("button", { name: "Delete" }).querySelector("[data-icon]")?.getAttribute("data-icon")).toBe("Trash");
    expect(menu.queryByRole("button", { name: "Restore" })).toBeNull();
  });

  it("archives without asking, says so and undoes it from the notice", async () => {
    const { client, onGone, menu } = await openActions("session-done");
    await userEvent.click(menu.getByRole("button", { name: "Archive" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "session.archive", sessionId: "session-done" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onGone).toHaveBeenCalledExactlyOnceWith(["session-done"]);
    expect(screen.getByRole("status").textContent).toBe("Archived Tidy the demo README.");
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "session.restore", sessionId: "session-done" });
    expect(screen.getByRole("status").textContent).toBe("Restored.");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("keeps Undo and says why when the computer refuses it", async () => {
    const { client, menu } = await openActions("session-done");
    await userEvent.click(menu.getByRole("button", { name: "Archive" }));
    client.command.mockRejectedValueOnce(new ClientError("not_archived", "This session is not archived."));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByRole("alert").textContent).toBe("This session is not archived any more. Nothing was changed.");
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("asks before archiving stops running work, and sends nothing on Cancel", async () => {
    const { client, onGone, menu } = await openActions("session-running");
    await userEvent.click(menu.getByRole("button", { name: "Archive" }));
    const sheet = within(screen.getByRole("dialog", { name: "Archive session" }));
    expect(sheet.getByText('"Draft release notes" is still running. Archiving stops its current work.')).toBeTruthy();
    expect(document.activeElement).toBe(sheet.getByRole("button", { name: "Cancel" }));
    await userEvent.click(sheet.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(client.command).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Open actions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Session actions" })).getByRole("button", { name: "Archive" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Archive session" })).getByRole("button", { name: "Stop work and archive" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "session.archive", sessionId: "session-running", confirmRunning: true });
    expect(onGone).toHaveBeenCalledWith(["session-running"]);
  });

  it("always asks before deleting: names the session, says what is lost and that it cannot be undone", async () => {
    const { client, onGone, menu } = await openActions("session-done");
    await userEvent.click(menu.getByRole("button", { name: "Delete" }));
    const sheet = within(screen.getByRole("dialog", { name: "Delete session" }));
    expect(sheet.getByText("Tidy the demo README")).toBeTruthy();
    expect(sheet.getByText(/permanently deletes the conversation, its saved draft, queued prompts, session content, every artifact it saved \(notes, plans and kept answers\) and every candidate or generation proposal/)).toBeTruthy();
    expect(sheet.getByText("This cannot be undone.")).toBeTruthy();
    expect(document.activeElement).toBe(sheet.getByRole("button", { name: "Cancel deletion" }));
    expect(client.command).not.toHaveBeenCalled();
    await userEvent.click(sheet.getByRole("button", { name: "Cancel deletion" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(client.command).not.toHaveBeenCalled();
    expect(onGone).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Open actions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Session actions" })).getByRole("button", { name: "Delete" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Delete session" })).getByRole("button", { name: "Delete session" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "session.delete", sessionId: "session-done", expectedRevision: 1, confirm: true });
    expect(onGone).toHaveBeenCalledExactlyOnceWith(["session-done"]);
    expect(screen.getByRole("status").textContent).toBe("Deleted Tidy the demo README.");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("warns that deleting stops running work and confirms that to the computer", async () => {
    const { client, menu } = await openActions("session-approval");
    await userEvent.click(menu.getByRole("button", { name: "Delete" }));
    const sheet = within(screen.getByRole("dialog", { name: "Delete session" }));
    expect(sheet.getByText('"Run the fixture test suite" is still running. Deleting stops its current work.')).toBeTruthy();
    await userEvent.click(sheet.getByRole("button", { name: "Stop work and delete" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "session.delete", sessionId: "session-approval", expectedRevision: 1, confirm: true, confirmRunning: true });
  });

  it("says that attached sessions go with it, and binds the action to the tree that was shown", async () => {
    const snapshot = fixtureSnapshot();
    snapshot.sessions.push(fixtureSession("session-side", "Generated side chat", { kind: "side", parentSessionId: "session-done" }));
    const children = (action: string) => ({ action, expected: [{ sessionId: "session-side", parentSessionId: "session-done" }] });
    const { client, onGone, menu } = await openActions("session-done", snapshot);
    await userEvent.click(menu.getByRole("button", { name: "Delete" }));
    const sheet = within(screen.getByRole("dialog", { name: "Delete session" }));
    expect(sheet.getByText("Its 1 attached session, such as side chats, is deleted with it.")).toBeTruthy();
    await userEvent.click(sheet.getByRole("button", { name: "Delete session" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "session.delete", sessionId: "session-done", expectedRevision: 1, confirm: true, children: children("delete") });
    expect(onGone).toHaveBeenCalledWith(["session-done", "session-side"]);
    expect(screen.getByRole("status").textContent).toBe("Deleted Tidy the demo README and its 1 attached session.");

    await userEvent.click(screen.getByRole("button", { name: "Open actions" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Session actions" })).getByRole("button", { name: "Archive" }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "session.archive", sessionId: "session-done", children: children("archive") });
    client.command.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(client.command.mock.calls.map(([command]) => command)).toEqual([{ type: "session.restore", sessionId: "session-done" }, { type: "session.restore", sessionId: "session-side" }]);
  });

  it("shows the computer's reason when it refuses, keeps the question open and reads the session again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { client, onGone, menu } = await openActions("session-done");
    await userEvent.click(menu.getByRole("button", { name: "Delete" }));
    const sheet = within(screen.getByRole("dialog", { name: "Delete session" }));
    client.command.mockRejectedValueOnce(new ClientError("cleanup_failed", 'The project\'s cleanup script "fixture-cleanup" failed (exit code 1), so the session was kept. Fix the script, or remove the session with skipCleanup.'));
    await userEvent.click(sheet.getByRole("button", { name: "Delete session" }));
    expect(sheet.getByRole("alert").textContent).toBe('The project\'s cleanup script "fixture-cleanup" failed (exit code 1), so the session was kept. Fix the script, or delete the session on your computer, where you can skip the cleanup.');
    expect(client.refreshNow).toHaveBeenCalledOnce();
    client.command.mockRejectedValueOnce(new ClientError("revision_conflict", "Another client changed this first."));
    await userEvent.click(sheet.getByRole("button", { name: "Delete session" }));
    expect(sheet.getByRole("alert").textContent).toMatch(/changed on your computer or another device first\. Nothing was applied/);
    client.command.mockRejectedValueOnce(new ClientError("winddown_inspection", "Inspect the checkpoint before deleting its session owner."));
    await userEvent.click(sheet.getByRole("button", { name: "Delete session" }));
    expect(sheet.getByRole("alert").textContent).toBe("Inspect the checkpoint before deleting its session owner. That needs Moguri on your computer.");
    expect(onGone).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("asks again with the computer's warning when work started after the phone last read the session", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { client, menu } = await openActions("session-done");
    const warning = '"Tidy the demo README" is still running. Archiving stops its current work. Confirm that you want to stop it to continue; nothing was changed.';
    client.command.mockRejectedValueOnce(new ClientError("session_running", warning));
    await userEvent.click(menu.getByRole("button", { name: "Archive" }));
    const sheet = within(await screen.findByRole("dialog", { name: "Archive session" }));
    expect(sheet.getByText(warning)).toBeTruthy();
    expect(sheet.queryByRole("alert")).toBeNull();
    await userEvent.click(sheet.getByRole("button", { name: "Stop work and archive" }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "session.archive", sessionId: "session-done", confirmRunning: true });
  });

  it("offers Restore for an archived session, and still Delete", async () => {
    const { client, onGone, menu } = await openActions("session-done", archived(fixtureSnapshot(), "session-done"));
    expect(menu.queryByRole("button", { name: "Archive" })).toBeNull();
    expect(menu.getByRole("button", { name: "Delete" })).toBeTruthy();
    const restore = menu.getByRole("button", { name: "Restore" });
    expect(restore.querySelector("[data-icon]")?.getAttribute("data-icon")).toBe("Up");
    await userEvent.click(restore);
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "session.restore", sessionId: "session-done" });
    expect(screen.getByRole("status").textContent).toBe("Restored Tidy the demo README.");
    expect(onGone).not.toHaveBeenCalled();
  });
});

describe("the session list", () => {
  function List({ snapshot, onActions }: { snapshot: Snapshot; onActions: (id: string) => void }) {
    const [filters, setFilters] = useFilters();
    return <SessionList snapshot={snapshot} filters={filters} onFilters={setFilters} onOpen={() => {}} onActions={(session) => onActions(session.id)} />;
  }
  const useFilters = () => useState<SessionFilters>(NO_FILTERS);
  const titles = () => screen.getAllByRole("listitem").map((row) => row.querySelector(".title")?.textContent);

  it("has an actions button on every row, named for what it does and described by the session", async () => {
    const onActions = vi.fn();
    render(<List snapshot={fixtureSnapshot()} onActions={onActions} />);
    const rows = screen.getAllByRole("listitem"), buttons = rows.map((row) => within(row).getByRole("button", { name: "Session actions" }));
    expect(buttons).toHaveLength(4);
    expect(buttons.map((button) => document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent)).toEqual(titles());
    const done = rows.find((row) => row.textContent?.includes("Tidy the demo README"))!;
    within(done).getByRole("button", { name: "Session actions" }).focus();
    await userEvent.keyboard("{Enter}");
    expect(onActions).toHaveBeenCalledExactlyOnceWith("session-done");
  });

  it("shows archived sessions only under Archived, with their count", async () => {
    render(<List snapshot={archived(fixtureSnapshot(), "session-done")} onActions={() => {}} />);
    expect(titles()).toHaveLength(3);
    expect(titles().join()).not.toContain("Tidy the demo README");
    const toggle = screen.getByRole("button", { name: "Archived (1)" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    await userEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("list", { name: "Archived sessions" })).toBeTruthy();
    expect(titles()).toEqual(["sample-project Tidy the demo README"]);
    await userEvent.click(toggle);
    expect(titles()).toHaveLength(3);
  });

  it("says so when nothing is archived, and when everything is", async () => {
    const snapshot = fixtureSnapshot();
    render(<List snapshot={snapshot} onActions={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Archived" }));
    expect(screen.getByText("No archived sessions.")).toBeTruthy();
    cleanup();
    for (const entry of snapshot.sessions) archived(snapshot, entry.id);
    render(<List snapshot={snapshot} onActions={() => {}} />);
    expect(screen.getByText("Every session is archived. Tap Archived to see them.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Archived (4)" })).toBeTruthy();
  });
});

describe("a session's screen", () => {
  const openScreen = (snapshot: Snapshot, sessionId: string, client = stubClient()) => {
    const onActions = vi.fn(), session = snapshot.sessions.find((entry) => entry.id === sessionId)!;
    render(<SessionScreen client={asClient(client)} origin={ORIGIN} deviceId={DEVICE} snapshot={snapshot} session={session} onBack={() => {}} onOpenSession={() => {}} onActions={onActions} />);
    return { client, onActions, session };
  };

  it("opens the session's actions from its header", async () => {
    const { onActions, session } = openScreen(archived(fixtureSnapshot(), "session-done"), "session-done");
    await userEvent.click(screen.getByRole("button", { name: "Session actions" }));
    expect(onActions).toHaveBeenCalledExactlyOnceWith(session);
    expect(screen.getByText("This session is archived. Restore it from its actions to continue.")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Prompt" })).toBeNull();
  });

  it("offers Continue for interrupted work, and shows why the computer refuses", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const snapshot = fixtureSnapshot(), done = snapshot.sessions.find((entry) => entry.id === "session-done")!;
    Object.assign(done, { readOnly: true, status: "stopped", interruption: { cause: "shutdown", turnId: "turn-d", queuedItemIds: [], at: "2026-01-02T10:00:00.000Z" } });
    const { client } = openScreen(snapshot, "session-done");
    const notice = within(screen.getByRole("region", { name: "Interrupted work" }));
    expect(notice.getByText("Stopped mid-turn when Moguri quit. Continue asks the agent to check where it left off first.")).toBeTruthy();
    await userEvent.click(notice.getByRole("button", { name: "Continue" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "session.continue", sessionId: "session-done" });
    client.command.mockRejectedValueOnce(new ClientError("workspace_unconfirmed", "Another turn in this chat's workspace failed or has unconfirmed effects."));
    await userEvent.click(notice.getByRole("button", { name: "Continue" }));
    expect(notice.getByRole("alert").textContent).toBe("Another turn in this chat's workspace failed or has unconfirmed effects. That needs Moguri on your computer.");
  });

  it("shows no interrupted work for a session without any", () => {
    const snapshot = fixtureSnapshot();
    Object.assign(snapshot.sessions.find((entry) => entry.id === "session-done")!, { readOnly: true });
    openScreen(snapshot, "session-done");
    expect(screen.queryByRole("region", { name: "Interrupted work" })).toBeNull();
  });
});
