import { ClientError, type Command, type ExternalSnapshot, type Snapshot } from "@moguri-dev/sdk";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EXTERNAL_BACKGROUND, EXTERNAL_REQUEST, EXTERNAL_TERMINAL, fakeExternal } from "../scripts/fake-gateway/external.ts";
import { fixtureSnapshot } from "../scripts/fake-gateway/fixtures.ts";
import type { PhoneClient } from "../src/gateway/client.ts";
import { externalFromHash, sessionFromHash } from "../src/gateway/push.ts";
import { ExternalList, ExternalRequests, ExternalScreen, hasExternal } from "../src/ui/External.tsx";

/** The fixture profile with the fake gateway's two generated external sessions. */
function observed(change: (external: ExternalSnapshot) => void = () => {}): { snapshot: Snapshot; fake: ReturnType<typeof fakeExternal> } {
  const snapshot = fixtureSnapshot(), fake = fakeExternal(() => snapshot);
  fake.observe();
  const external = structuredClone(fake.snapshot());
  change(external);
  Object.assign(snapshot, { external });
  Object.assign(snapshot.settings.values, { externalSessions: { enabled: true } });
  return { snapshot, fake };
}
function stubClient(fake: ReturnType<typeof fakeExternal>, listener: "listening" | "failed" = "listening") {
  return {
    command: vi.fn(async (_command: Command) => ({})),
    query: vi.fn(async (query: { type: string; id?: string }) => {
      if (query.type === "external.status") return { type: query.type, status: { enabled: true, listener: { state: listener, port: 47_843, diagnostic: null }, hooks: null, approvalWaitSeconds: 25 } };
      return fake.read(query as never);
    }),
  };
}
function show(id: string, options: { change?: (external: ExternalSnapshot) => void; listener?: "listening" | "failed" } = {}) {
  const { snapshot, fake } = observed(options.change), client = stubClient(fake, options.listener), onBack = vi.fn();
  render(<ExternalScreen client={client as unknown as PhoneClient} snapshot={snapshot} session={snapshot.external!.sessions.find((entry) => entry.id === id)!} onBack={onBack} />);
  return { client, snapshot, onBack };
}
const steer = () => within(screen.getByRole("region", { name: "Steer this session" }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("the external sessions list", () => {
  it("shows on the home screen only when the setting is on or a session is known", () => {
    const off = fixtureSnapshot();
    expect(hasExternal(off)).toBe(false);
    Object.assign(off.settings.values, { externalSessions: { enabled: true } });
    expect(hasExternal(off)).toBe(true);
    const { snapshot } = observed();
    Object.assign(snapshot.settings.values, { externalSessions: { enabled: false } });
    expect(hasExternal(snapshot)).toBe(true);
  });
  it("lists each session with its folder, name and state, the one that waits marked, and opens it", async () => {
    const { snapshot } = observed(), onOpen = vi.fn();
    render(<ExternalList snapshot={snapshot} onOpen={onOpen} />);
    const rows = within(screen.getByRole("list", { name: "External sessions" })).getAllByRole("button");
    expect(rows.map((row) => row.querySelector(".title")?.textContent)).toEqual(["workspace/sample-project Generated widget tidy-up", "workspace/garden-notes bg-12"]);
    expect(rows[0]!.querySelector(".status")?.textContent).toBe("1 to answer");
    expect(rows[1]!.querySelector(".status")?.textContent).toMatch(/^Working/);
    expect(screen.getByText(/no budget, cap or Moguri approval rule applies to them/)).toBeTruthy();
    await userEvent.click(rows[1]!);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(EXTERNAL_BACKGROUND);
  });
  it("says when the hook is missing, when the computer cannot list sessions, and when the feature is off", () => {
    const { snapshot } = observed((external) => { external.hooks = external.hooks && { ...external.hooks, installed: false }; external.watch = { status: "failing", diagnostic: "The generated claude command was not found.", at: "2026-01-02T10:00:00.000Z" }; });
    Object.assign(snapshot.settings.values, { externalSessions: { enabled: false } });
    render(<ExternalList snapshot={snapshot} onOpen={() => {}} />);
    expect(screen.getByText(/Moguri's hook is not installed in Claude Code.*Install it in Moguri on your computer\./)).toBeTruthy();
    expect(screen.getByText("Your computer cannot list Claude Code sessions right now: The generated claude command was not found.")).toBeTruthy();
    expect(screen.getByText("External sessions are turned off on your computer, so this list no longer changes.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /install/i })).toBeNull();
  });
  it("says so when nothing runs outside Moguri", () => {
    const { snapshot } = observed((external) => { external.sessions = []; external.approvals = []; });
    render(<ExternalList snapshot={snapshot} onOpen={() => {}} />);
    expect(screen.getByText("No Claude Code session is running outside Moguri.")).toBeTruthy();
  });
  it("puts a waiting permission request in the Inbox, and nothing once it is answered", async () => {
    const { snapshot } = observed(), onOpen = vi.fn();
    render(<ExternalRequests snapshot={snapshot} onOpen={onOpen} />);
    await userEvent.click(within(screen.getByRole("list", { name: "External permission requests" })).getByRole("button", { name: /Generated widget tidy-up: allow Bash\?/ }));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(EXTERNAL_TERMINAL);
    cleanup();
    const answered = observed((external) => { external.approvals[0] = { ...external.approvals[0]!, status: "allowed" }; });
    const { container } = render(<ExternalRequests snapshot={answered.snapshot} onOpen={onOpen} />);
    expect(container.textContent).toBe("");
  });
  it("opens from a notification by its own address, apart from a Moguri session's", () => {
    expect(externalFromHash(`#external=${EXTERNAL_TERMINAL}`)).toBe(EXTERNAL_TERMINAL);
    expect(externalFromHash("#session=session-done")).toBeNull();
    expect(sessionFromHash(`#external=${EXTERNAL_TERMINAL}`)).toBeNull();
  });
});

describe("an external session", () => {
  it("shows what it is, where it runs and what it did, and goes back", async () => {
    const { client, onBack } = show(EXTERNAL_TERMINAL);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("workspace/sample-project Generated widget tidy-up");
    expect(screen.getByText("/Users/sample/workspace/sample-project")).toBeTruthy();
    const activity = within(screen.getByRole("region", { name: "Activity" }));
    await waitFor(() => expect(activity.getAllByRole("listitem")).toHaveLength(3));
    expect(activity.getAllByRole("listitem").map((item) => item.querySelector("strong")?.textContent)).toEqual(["Prompt", "Edit", "Permission asked"]);
    expect(client.query).toHaveBeenCalledWith({ type: "external.activity", id: EXTERNAL_TERMINAL, limit: 50 }, expect.anything());
    await userEvent.click(screen.getByRole("button", { name: "Back to list" }));
    expect(onBack).toHaveBeenCalledOnce();
  });
  it("reads the transcript only when asked for it, as plain text", async () => {
    const { client } = show(EXTERNAL_TERMINAL);
    expect(client.query).not.toHaveBeenCalledWith(expect.objectContaining({ type: "external.transcript" }), expect.anything());
    await userEvent.click(screen.getByRole("tab", { name: "Transcript" }));
    const entries = within(await screen.findByRole("list", { name: "Transcript entries" })).getAllByRole("listitem");
    expect(entries.map((entry) => entry.textContent)).toEqual(["Generated prompt: tidy the sample widget.", "Generated reply: I will rename the widget and run the tests."]);
    expect(screen.getByText("The whole transcript.")).toBeTruthy();
  });
  it("allows or denies the one waiting request, and says how long Claude Code waits", async () => {
    const { client } = show(EXTERNAL_TERMINAL);
    const request = within(screen.getByRole("region", { name: "Permission request" }));
    expect(request.getByRole("heading", { name: "Allow Bash?" })).toBeTruthy();
    expect(request.getByText("npm test -- widgets")).toBeTruthy();
    expect(request.getByText(/then asks in its own terminal\. This answers this one call only\./)).toBeTruthy();
    await userEvent.click(request.getByRole("button", { name: "Allow once" }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "external.approval.respond", requestId: EXTERNAL_REQUEST, allow: true });
    await userEvent.click(request.getByRole("button", { name: "Deny" }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "external.approval.respond", requestId: EXTERNAL_REQUEST, allow: false });
  });
  it("shows the computer's reason when the request was answered or expired first", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = show(EXTERNAL_TERMINAL);
    client.command.mockRejectedValueOnce(new ClientError("external_approval_expired", "That request expired. Claude Code asked in its own terminal."));
    await userEvent.click(screen.getByRole("button", { name: "Allow once" }));
    expect(within(screen.getByRole("region", { name: "Permission request" })).getByRole("alert").textContent).toBe("That request expired. Claude Code asked in its own terminal.");
  });
  it("lists answered requests with how they ended", () => {
    show(EXTERNAL_TERMINAL, { change: (external) => { external.approvals[0] = { ...external.approvals[0]!, status: "expired", expiry: "timeout", closedAt: "2026-01-02T10:00:00.000Z" }; } });
    expect(screen.queryByRole("region", { name: "Permission request" })).toBeNull();
    expect(within(screen.getByRole("list", { name: "Answered requests" })).getByRole("listitem").textContent).toMatch(/^Bash: .+/);
  });
  it("queues a note for a terminal session, and cannot prompt or stop it, with the reason", async () => {
    const { client } = show(EXTERNAL_TERMINAL);
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    await userEvent.type(steer().getByRole("textbox", { name: "Note" }), "Generated note: skip the slow test.");
    await userEvent.click(steer().getByRole("button", { name: "Queue the note" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "external.note.queue", id: EXTERNAL_TERMINAL, text: "Generated note: skip the slow test." });
    expect((steer().getByRole("textbox", { name: "Note" }) as HTMLTextAreaElement).value).toBe("");
    await userEvent.click(steer().getByRole("tab", { name: "Prompt" }));
    expect((steer().getByRole("textbox", { name: "Prompt" }) as HTMLTextAreaElement).disabled).toBe(true);
    expect(steer().getByText(/Queue a note instead/)).toBeTruthy();
  });
  it("prompts and stops a background session", async () => {
    const { client } = show(EXTERNAL_BACKGROUND);
    await userEvent.click(steer().getByRole("tab", { name: "Prompt" }));
    await userEvent.type(steer().getByRole("textbox", { name: "Prompt" }), "Generated prompt: also weed bed two.");
    await userEvent.click(steer().getByRole("button", { name: "Send the prompt" }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "external.prompt.send", id: EXTERNAL_BACKGROUND, text: "Generated prompt: also weed bed two." });
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "external.stop", id: EXTERNAL_BACKGROUND });
  });
  it("withdraws a waiting note", async () => {
    const { client } = show(EXTERNAL_TERMINAL, { change: (external) => { external.sessions[0]!.notes = [{ id: "note-1", externalSessionId: EXTERNAL_TERMINAL, text: "Generated note: skip the slow test.", queuedAt: "2026-01-02T10:00:00.000Z" }]; } });
    const waiting = within(screen.getByRole("region", { name: "Waiting notes" }));
    expect(waiting.getByText("Generated note: skip the slow test.")).toBeTruthy();
    await userEvent.click(waiting.getByRole("button", { name: "Withdraw the note" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "external.note.withdraw", noteId: "note-1" });
  });
  it("refuses a note longer than the bound before sending it", async () => {
    const { client } = show(EXTERNAL_TERMINAL);
    await userEvent.click(steer().getByRole("textbox", { name: "Note" }));
    await userEvent.paste("n".repeat(8 * 1024 + 1));
    expect(steer().getByRole("alert").textContent).toBe("That is longer than 8 KiB. Shorten it.");
    expect((steer().getByRole("button", { name: "Queue the note" }) as HTMLButtonElement).disabled).toBe(true);
    expect(client.command).not.toHaveBeenCalled();
  });
  it("cannot answer or note without the hook or while the listener is down, and says which", async () => {
    show(EXTERNAL_TERMINAL, { change: (external) => { external.hooks = external.hooks && { ...external.hooks, installed: false }; } });
    expect((screen.getByRole("button", { name: "Allow once" }) as HTMLButtonElement).disabled).toBe(true);
    expect((steer().getByRole("textbox", { name: "Note" }) as HTMLTextAreaElement).disabled).toBe(true);
    expect(steer().getByText(/Install it first/)).toBeTruthy();
    cleanup();
    show(EXTERNAL_TERMINAL, { listener: "failed" });
    await waitFor(() => expect((screen.getByRole("button", { name: "Allow once" }) as HTMLButtonElement).disabled).toBe(true));
  });
  it("lists what was sent to it and never offers to take it over or install the hook", () => {
    show(EXTERNAL_BACKGROUND, { change: (external) => { external.actions = [{ id: "action-1", kind: "prompt", externalSessionId: EXTERNAL_BACKGROUND, preview: "Generated prompt", status: "unconfirmed", exitCode: null, copied: false,
      diagnostic: "Moguri stopped before Claude Code answered.", startedAt: "2026-01-02T10:00:00.000Z", endedAt: null }]; } });
    expect(within(screen.getByRole("list", { name: "Sent to this session" })).getByRole("listitem").textContent).toMatch(/^Prompt at .+: outcome unknown \(Moguri stopped before Claude Code answered\.\)$/);
    expect(screen.queryByRole("button", { name: /take over|adopt|install|refresh/i })).toBeNull();
  });
});
