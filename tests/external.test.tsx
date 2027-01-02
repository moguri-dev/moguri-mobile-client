import { ClientError, type Command, type ExternalSnapshot, type Snapshot } from "@moguri-dev/sdk";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXTERNAL_BACKGROUND, EXTERNAL_QUESTION, EXTERNAL_REQUEST, EXTERNAL_TERMINAL, fakeExternal } from "../scripts/fake-gateway/external.ts";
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
  render(<ExternalScreen client={client as unknown as PhoneClient} origin="https://phone.test" deviceId="device-1" snapshot={snapshot} session={snapshot.external!.sessions.find((entry) => entry.id === id)!} onBack={onBack} />);
  return { client, snapshot, onBack };
}
const steer = () => within(screen.getByRole("region", { name: "Message to Claude Code" }));
beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} }); });
afterEach(() => { cleanup(); sessionStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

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
    expect(rows.every((row) => row.querySelector('[data-provider-logo="claude"]'))).toBe(true);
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
    await userEvent.click(within(screen.getByRole("list", { name: "External requests" })).getByRole("button", { name: /Generated widget tidy-up: allow Bash\?/ }));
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
  it("reads as a normal chat: Markdown, tool steps, earlier messages, and goes back", async () => {
    const { client, onBack } = show(EXTERNAL_TERMINAL);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("workspace/sample-project Generated widget tidy-up");
    const conversation = await screen.findByRole("list", { name: "Conversation" });
    expect((await within(conversation).findByText("renamed")).tagName).toBe("STRONG");
    expect(within(conversation).queryByText("Generated thought.")).toBeNull();
    await userEvent.click(within(conversation).getByText("1 step"));
    expect(await within(conversation).findByText("src/widgets/demo-widget.ts")).toBeTruthy();
    expect(within(conversation).getByText("export const generated = true;")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Show earlier messages" }));
    expect(await screen.findByText("Generated prompt: tidy the sample widget.")).toBeTruthy();
    expect(client.query).toHaveBeenCalledWith({ type: "external.chat", id: EXTERNAL_TERMINAL, before: 1 });
    expect(screen.queryByRole("button", { name: "Show earlier messages" })).toBeNull();
    expect(screen.getByRole("button", { name: "Turns" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Back to list" }));
    expect(onBack).toHaveBeenCalledOnce();
  });
  it("fills the panes of a normal chat from its folder and transcript", async () => {
    show(EXTERNAL_TERMINAL);
    await screen.findByText("renamed");
    await userEvent.click(screen.getByRole("tab", { name: "Code change" }));
    expect(await screen.findByText("feat/generated")).toBeTruthy();
    await userEvent.click(screen.getByRole("tab", { name: "Files" }));
    await userEvent.click(await screen.findByRole("button", { name: "README.md" }));
    expect((await screen.findByLabelText("File README.md")).textContent).toContain("generated = true");
    await userEvent.click(screen.getByRole("tab", { name: "Plan" }));
    expect(screen.getByText("1 of 2 done")).toBeTruthy();
    await userEvent.click(screen.getByRole("tab", { name: "Insights" }));
    expect(screen.getByText("/Users/sample/workspace/sample-project")).toBeTruthy();
    expect(screen.getByText("claude-generated-1")).toBeTruthy();
    const activity = within(screen.getByRole("region", { name: "Activity" }));
    await waitFor(() => expect(activity.getAllByRole("listitem").map((item) => item.querySelector("strong")?.textContent)).toEqual(["Prompt", "Edit", "Permission asked"]));
  });
  it("says why the transcript cannot be read and tries again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { snapshot, fake } = observed(), client = stubClient(fake), read = client.query.getMockImplementation()!;
    let broken = true;
    client.query.mockImplementation(async (query) => { if (broken && query.type === "external.chat") throw new Error("The generated transcript is gone."); return read(query); });
    render(<ExternalScreen client={client as unknown as PhoneClient} origin="https://phone.test" deviceId="device-1" snapshot={snapshot} session={snapshot.external!.sessions[0]!} onBack={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toContain("The generated transcript is gone.");
    broken = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("renamed")).toBeTruthy();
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
  it("answers questions with offered options and own words, skips an empty one, and can decline", async () => {
    const asked = fakeExternal(fixtureSnapshot); asked.observe(); asked.ask();
    const change = (external: ExternalSnapshot) => { external.approvals = structuredClone(asked.snapshot().approvals); };
    const { snapshot } = observed(change);
    render(<ExternalRequests snapshot={snapshot} onOpen={() => {}} />);
    expect(screen.getByRole("button", { name: /Generated widget tidy-up: Which generated colour\?/ })).toBeTruthy();
    cleanup();
    const { client } = show(EXTERNAL_TERMINAL, { change }), form = within(screen.getByRole("region", { name: "Questions" }));
    expect(screen.queryByRole("region", { name: "Permission request" })).toBeNull();
    const send = form.getByRole("button", { name: "Send answers" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    await userEvent.click(form.getByRole("checkbox", { name: "Docs" }));
    await userEvent.click(form.getByRole("checkbox", { name: "Parser" }));
    await userEvent.type(form.getByRole("textbox", { name: "Your own answer to: Which generated parts?" }), " Tests ");
    await userEvent.click(send);
    expect(client.command).toHaveBeenLastCalledWith({ type: "external.question.answer", requestId: EXTERNAL_QUESTION, answers: [{ choices: [] }, { choices: [0, 1], text: "Tests" }] });
    await userEvent.click(form.getByRole("radio", { name: /Red/ }));
    await userEvent.type(form.getByRole("textbox", { name: "Your own answer to: Which generated colour?" }), "Green");
    expect((form.getByRole("radio", { name: /Red/ }) as HTMLInputElement).checked).toBe(false);
    await userEvent.click(send);
    expect(client.command).toHaveBeenLastCalledWith({ type: "external.question.answer", requestId: EXTERNAL_QUESTION, answers: [{ choices: [], text: "Green" }, { choices: [0, 1], text: "Tests" }] });
    await userEvent.click(form.getByRole("button", { name: "Don't answer" }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "external.approval.respond", requestId: EXTERNAL_QUESTION, allow: false });
  });
  it("follows a session from its header, and shows that the computer follows all of them", async () => {
    const { client } = show(EXTERNAL_TERMINAL), follow = () => screen.getByRole("button", { name: "Notify me about this session" });
    expect(follow().getAttribute("aria-pressed")).toBe("false");
    await userEvent.click(follow());
    expect(client.command).toHaveBeenLastCalledWith({ type: "external.follow", id: EXTERNAL_TERMINAL, follow: true });
    cleanup();
    const { snapshot, fake } = observed();
    Object.assign(snapshot.settings.values, { externalSessions: { enabled: true, followAgents: ["claude-code"] } });
    const all = stubClient(fake);
    render(<ExternalScreen client={all as unknown as PhoneClient} origin="https://phone.test" deviceId="device-1" snapshot={snapshot} session={snapshot.external!.sessions[0]!} onBack={() => {}} />);
    expect(follow().getAttribute("aria-pressed")).toBe("true");
    await userEvent.click(follow());
    expect(all.command).toHaveBeenLastCalledWith({ type: "external.follow", id: EXTERNAL_TERMINAL, follow: false });
  });
  it("lists answered requests with how they ended", async () => {
    show(EXTERNAL_TERMINAL, { change: (external) => { external.approvals[0] = { ...external.approvals[0]!, status: "expired", expiry: "timeout", closedAt: "2026-01-02T10:00:00.000Z" }; } });
    expect(screen.queryByRole("region", { name: "Permission request" })).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "Insights" }));
    expect(within(screen.getByRole("list", { name: "Answered requests" })).getByRole("listitem").textContent).toMatch(/^Bash: .+/);
  });
  it("sends a message to a terminal session, and offers no stop", async () => {
    const { client } = show(EXTERNAL_TERMINAL);
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    await userEvent.type(steer().getByRole("textbox"), "Generated note: skip the slow test.");
    await userEvent.click(steer().getByRole("button", { name: "Send message" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "external.note.queue", id: EXTERNAL_TERMINAL, text: "Generated note: skip the slow test." });
    expect((steer().getByRole("textbox") as HTMLTextAreaElement).value).toBe("");
  });
  it("says what a message does: steers a working session, wakes an idle one only when it can, continues an ended one", async () => {
    const as = (state: "working" | "idle" | "stopped", wakes = false) => { cleanup(); return show(EXTERNAL_TERMINAL, { change: (external) => { external.approvals = []; external.sessions[0]!.state = state; if (wakes) external.sessions[0]!.source.wakes = true; } }).client; };
    as("working");
    expect(steer().getByText("Claude reads this after its current step.")).toBeTruthy();
    as("idle");
    expect(steer().getByText(/^Moguri can't wake this session yet\./)).toBeTruthy();
    as("idle", true);
    expect(steer().getByText("Wakes this session with your message.")).toBeTruthy();
    const client = as("stopped");
    expect(steer().getByText("Continues this ended session in the background.")).toBeTruthy();
    await userEvent.type(steer().getByRole("textbox"), "Generated prompt: one more thing.");
    await userEvent.click(steer().getByRole("button", { name: "Send prompt" }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "external.prompt.send", id: EXTERNAL_TERMINAL, text: "Generated prompt: one more thing." });
  });
  it("prompts an idle background session, messages a working one, and stops it", async () => {
    const { client } = show(EXTERNAL_BACKGROUND, { change: (external) => { external.sessions[1]!.state = "idle"; } });
    await userEvent.type(steer().getByRole("textbox"), "Generated prompt: also weed bed two.");
    await userEvent.click(steer().getByRole("button", { name: "Send prompt" }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "external.prompt.send", id: EXTERNAL_BACKGROUND, text: "Generated prompt: also weed bed two." });
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "external.stop", id: EXTERNAL_BACKGROUND });
    cleanup();
    show(EXTERNAL_BACKGROUND);
    expect(steer().getByRole("button", { name: "Send message" })).toBeTruthy();
    expect(steer().getByText("Claude reads this after its current step.")).toBeTruthy();
  });
  it("withdraws a waiting note", async () => {
    const { client } = show(EXTERNAL_TERMINAL, { change: (external) => { external.sessions[0]!.notes = [{ id: "note-1", externalSessionId: EXTERNAL_TERMINAL, text: "Generated note: skip the slow test.", queuedAt: "2026-01-02T10:00:00.000Z" }]; } });
    const waiting = within(screen.getByRole("region", { name: "Waiting messages" }));
    expect(waiting.getByText("Generated note: skip the slow test.")).toBeTruthy();
    await userEvent.click(waiting.getByRole("button", { name: "Withdraw the message" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "external.note.withdraw", noteId: "note-1" });
  });
  it("refuses a note longer than the bound before sending it", async () => {
    const { client } = show(EXTERNAL_TERMINAL);
    await userEvent.click(steer().getByRole("textbox"));
    await userEvent.paste("n".repeat(8 * 1024 + 1));
    expect(steer().getByRole("alert").textContent).toBe("That is longer than 8 KiB. Shorten it.");
    expect((steer().getByRole("button", { name: "Send message" }) as HTMLButtonElement).disabled).toBe(true);
    expect(client.command).not.toHaveBeenCalled();
  });
  it("cannot answer or note without the hook or while the listener is down, and says which", async () => {
    show(EXTERNAL_TERMINAL, { change: (external) => { external.hooks = external.hooks && { ...external.hooks, installed: false }; } });
    expect((screen.getByRole("button", { name: "Allow once" }) as HTMLButtonElement).disabled).toBe(true);
    expect((steer().getByRole("textbox") as HTMLTextAreaElement).disabled).toBe(true);
    expect(steer().getByText(/Install it first/)).toBeTruthy();
    cleanup();
    show(EXTERNAL_TERMINAL, { listener: "failed" });
    await waitFor(() => expect((screen.getByRole("button", { name: "Allow once" }) as HTMLButtonElement).disabled).toBe(true));
  });
  it("lists what was sent to it and never offers to take it over or install the hook", async () => {
    show(EXTERNAL_BACKGROUND, { change: (external) => { external.actions = [{ id: "action-1", kind: "prompt", externalSessionId: EXTERNAL_BACKGROUND, preview: "Generated prompt", status: "unconfirmed", exitCode: null, copied: false,
      diagnostic: "Moguri stopped before Claude Code answered.", startedAt: "2026-01-02T10:00:00.000Z", endedAt: null }]; } });
    await userEvent.click(screen.getByRole("tab", { name: "Insights" }));
    expect(within(screen.getByRole("list", { name: "Sent to this session" })).getByRole("listitem").textContent).toMatch(/^Prompt at .+: outcome unknown \(Moguri stopped before Claude Code answered\.\)$/);
    expect(screen.queryByRole("button", { name: /take over|adopt|install|refresh/i })).toBeNull();
  });
});
