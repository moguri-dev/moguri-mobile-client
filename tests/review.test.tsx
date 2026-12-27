import { ClientError, type Command, type ReviewNote, type ReviewPreview, type ReviewRun, type Snapshot } from "@moguri-dev/sdk";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../scripts/fake-gateway/fixtures.ts";
import { WORKING_DIFF } from "../scripts/fake-gateway/panes.ts";
import type { PhoneClient } from "../src/gateway/client.ts";
import { Review } from "../src/ui/panes/Review.tsx";
import { previewFacts, previewNotes, runLine, sendable, reviewNotes, reviewRuns } from "../src/ui/panes/review.ts";

const TARGET = { kind: "local" as const, base: "b".repeat(40), head: null }, PATH = "src/widgets/demo-widget.ts", DIGEST = "e".repeat(64);
const note = (id: string, change: Partial<ReviewNote> = {}): ReviewNote => ({ id, sessionId: "session-done", target: TARGET, path: PATH, side: "new", line: 2, endLine: 2,
  anchor: { before: [], text: ["  const name = \"demo\";"], after: [] }, body: `Generated note ${id}.`, author: { kind: "user" }, requirement: null, severity: null, state: "open",
  sentMessageId: null, githubCommentId: null, createdAt: "2026-01-02T10:00:00.000Z", updatedAt: "2026-01-02T10:00:00.000Z", ...change });
const run = (id: string, change: Partial<ReviewRun> = {}): ReviewRun => ({ id, sessionId: "session-done", target: TARGET, status: "running", modelId: "fixture-model", providerId: "fixture-cloud", inputDigest: DIGEST,
  inputBytes: { diff: 300, files: 2048, workItem: 0, rules: 512, total: 2860 }, truncation: { omittedFiles: [], workItemBytes: null, rulesBytes: null }, result: null, findings: 0, dropped: 0, noteIds: [],
  usage: null, error: null, startedAt: "2026-01-02T10:00:00.000Z", finishedAt: null, ...change });
const preview = (change: Partial<ReviewPreview> = {}): ReviewPreview => ({ type: "review.run.preview", target: TARGET, modelId: "fixture-model", inputDigest: DIGEST,
  inputBytes: { diff: 300, files: 2048, workItem: 0, rules: 512, total: 2860 }, truncation: { omittedFiles: [], workItemBytes: null, rulesBytes: null }, missing: ["work-item"], requests: 1,
  estimatedTokens: 4200, estimatedUsd: 0.0123, ...change });
const diff = (change: Record<string, unknown> = {}) => ({ type: "session.review_diff", target: TARGET, baseRef: "main", totalBytes: WORKING_DIFF.length, overLimit: false, diff: WORKING_DIFF,
  files: [{ path: PATH, status: "modified", bytes: 300, binary: false, untracked: false, included: true }], ...change });

function stubClient(answers: { preview?: () => ReviewPreview; diff?: (paths?: string[]) => unknown } = {}) {
  return {
    command: vi.fn(async (_command: Command) => ({})),
    query: vi.fn(async (query: { type: string; paths?: string[] }) => {
      if (query.type === "review.run.preview") return (answers.preview ?? preview)();
      if (query.type === "session.review_diff") return (answers.diff ?? (() => diff()))(query.paths);
      return { type: "review.notes", notes: [], runs: [] };
    }),
  };
}
function show(change: { notes?: ReviewNote[]; runs?: ReviewRun[]; session?: string; mutate?: (snapshot: Snapshot) => void } = {}, client = stubClient()) {
  const snapshot = fixtureSnapshot();
  Object.assign(snapshot, { reviewNotes: change.notes ?? [], reviewRuns: change.runs ?? [] });
  change.mutate?.(snapshot);
  const session = snapshot.sessions.find((entry) => entry.id === (change.session ?? "session-done"))!;
  render(<Review client={client as unknown as PhoneClient} session={session} snapshot={snapshot} />);
  return { client, snapshot, session };
}
const agent = () => within(screen.getByRole("region", { name: "Review agent" }));
const notes = () => within(screen.getByRole("region", { name: "Review notes" }));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.open = false; };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("review notes and runs of a session", () => {
  it("puts the notes to act on first, in file and line order, and keeps the other sessions' notes out", () => {
    const snapshot = { reviewNotes: [note("resolved", { state: "resolved" }), note("late", { line: 9, endLine: 9 }), note("sent", { state: "sent" }), note("whole", { path: null, line: 0, endLine: 0 }),
      note("early", { line: 1, endLine: 1, state: "outdated" }), note("other", { sessionId: "session-running" })] };
    expect(reviewNotes(snapshot, { sessionId: "session-done" }).map((entry) => entry.id)).toEqual(["early", "late", "whole", "sent", "resolved"]);
    expect(reviewNotes({}, { sessionId: "session-done" })).toEqual([]);
    expect([note("a"), note("b", { state: "outdated" }), note("c", { state: "sent" }), note("d", { state: "resolved" })].map(sendable)).toEqual([true, true, false, false]);
  });
  it("lists a session's runs newest first, and never words an unfinished run as finished", () => {
    const runs = [run("old", { startedAt: "2026-01-02T09:00:00.000Z", status: "interrupted" }), run("new", { startedAt: "2026-01-02T11:00:00.000Z" }), run("other", { sessionId: "session-running" })];
    expect(reviewRuns({ reviewRuns: runs }, { sessionId: "session-done" }).map((entry) => entry.id)).toEqual(["new", "old"]);
    expect(runs.map(runLine)).toEqual(["Interrupted when Moguri stopped", "Running", "Running"]);
    expect(runLine(run("done", { status: "finished", findings: 2, dropped: 1 }))).toBe("Finished: 2 findings, 1 dropped for not matching the change");
    expect(runLine(run("stopped", { status: "stopped" }))).toBe("Stopped");
  });
  it("says what a review would send and cost, and what it would lack", () => {
    expect(previewFacts(preview(), (id) => `Name of ${id}`)).toEqual([["Change", "This session's change"], ["Reviewer", "Name of fixture-model"],
      ["Sent", "2.8 KiB: diff 0.3 KiB, files 2.0 KiB, work item 0.0 KiB, rules 0.5 KiB"], ["Cost", "1 request, about 4,200 tokens, about $0.0123"]]);
    expect(previewFacts(preview({ modelId: null, requests: 2, estimatedTokens: null, estimatedUsd: null, target: { kind: "pull-request", repository: "sample-owner/sample-project", number: 12, headSha: "a".repeat(40) } }), String))
      .toEqual(expect.arrayContaining([["Change", "Pull request #12"], ["Reviewer", "No model chosen"], ["Cost", "2 requests, tokens unknown, cost unknown"]]));
    expect(previewNotes(preview({ missing: ["work-item", "repository-rules"], truncation: { omittedFiles: ["a.ts"], workItemBytes: 99_000, rulesBytes: null } }))).toEqual([
      "No work item is linked, so requirements will not be checked.", "The repository has no AGENTS.md or CONTRIBUTING.md to review against.", "Not sent in full, over the size bound: a.ts.", "The work item is over its bound and will be cut."]);
  });
});

describe("the review pane", () => {
  it("reads the notes, shows each with its place, lines, state and author, and resolves or reopens one", async () => {
    const { client } = show({ notes: [note("one", { severity: "blocker" }), note("two", { state: "resolved", author: { kind: "review-agent", runId: "r" } }),
      note("three", { path: null, line: 0, endLine: 0, state: "sent", author: { kind: "pull-request-check", checkId: 4 }, anchor: { before: [], text: [], after: [] } })] });
    await waitFor(() => expect(client.query).toHaveBeenCalledWith({ type: "review.notes", sessionId: "session-done" }, expect.anything()));
    const items = notes().getAllByRole("listitem");
    expect(items.map((item) => item.querySelector(".path")?.textContent)).toEqual([`${PATH}:2`, "Failed check", `${PATH}:2`]);
    expect(within(items[0]!).getByText("Blocker")).toBeTruthy();
    expect(items[0]!.querySelector(".quote")?.textContent).toBe("  const name = \"demo\";");
    expect(within(items[0]!).getByText("You")).toBeTruthy();
    expect(within(items[1]!).getByText("Sent to the agent")).toBeTruthy();
    expect(within(items[2]!).getByText("Review agent")).toBeTruthy();
    await userEvent.click(within(items[0]!).getByRole("button", { name: `Resolve the note on ${PATH}:2` }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "review.note.resolve", sessionId: "session-done", noteId: "one", resolved: true });
    await userEvent.click(within(items[2]!).getByRole("button", { name: "Reopen" }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "review.note.resolve", sessionId: "session-done", noteId: "two", resolved: false });
    expect(screen.queryByRole("button", { name: /edit|remove|delete/i })).toBeNull();
  });
  it("sends the picked open notes as one prompt at the queue's revision", async () => {
    const { client, session } = show({ notes: [note("one", { line: 1, endLine: 1 }), note("two"), note("three", { state: "sent" })] });
    expect(notes().getAllByRole("checkbox")).toHaveLength(2);
    await userEvent.click(notes().getByRole("checkbox", { name: `Send the note on ${PATH}:1` }));
    await userEvent.click(notes().getByRole("button", { name: "Send 1 note to the agent" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "review.notes.send", sessionId: "session-done", noteIds: ["two"], delivery: "queue", expectedRevision: session.queueRevision });
  });
  it("offers to steer or queue while the session works, and nothing to send for a read-only one", async () => {
    const { client } = show({ session: "session-running", notes: [note("one", { sessionId: "session-running" })] });
    await userEvent.click(notes().getByRole("button", { name: "Steer with 1 note" }));
    expect(client.command).toHaveBeenLastCalledWith(expect.objectContaining({ type: "review.notes.send", delivery: "steer", noteIds: ["one"] }));
    await userEvent.click(notes().getByRole("button", { name: "Queue" }));
    expect(client.command).toHaveBeenLastCalledWith(expect.objectContaining({ delivery: "queue" }));
    cleanup();
    show({ notes: [note("one")], mutate: (snapshot) => Object.assign(snapshot.sessions.find((entry) => entry.id === "session-done")!, { readOnly: true }) });
    expect(notes().queryByRole("button", { name: /Send|Steer|Queue/ })).toBeNull();
    expect(notes().getByText("This session takes no prompts, so its notes cannot be sent.")).toBeTruthy();
  });
  it("shows the computer's reason when a note cannot be sent", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = show({ notes: [note("one")] });
    client.command.mockRejectedValueOnce(new ClientError("revision_conflict", "Another client changed this first."));
    await userEvent.click(notes().getByRole("button", { name: "Send 1 note to the agent" }));
    expect(notes().getByRole("alert").textContent).toMatch(/changed on your computer or another device first/);
  });
  it("writes a note on a line of the change, with its side, line and severity, bound to the diff that was read", async () => {
    const { client } = show();
    const change = within(await screen.findByRole("region", { name: `Changes in ${PATH}` }));
    await userEvent.click(change.getByRole("button", { name: "Comment on line 2" }));
    const sheet = within(screen.getByRole("dialog", { name: "Add a review note" }));
    expect(document.activeElement).toBe(sheet.getByRole("textbox", { name: "Note" }));
    expect((sheet.getByRole("button", { name: "Add note" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(sheet.getByRole("textbox", { name: "Note" }), "Generated note: return the text directly.");
    await userEvent.selectOptions(sheet.getByRole("combobox", { name: "Severity" }), "issue");
    await userEvent.click(sheet.getByRole("button", { name: "Add note" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "review.note.add", sessionId: "session-done", target: TARGET, path: PATH, side: "new", line: 2, endLine: 2,
      body: "Generated note: return the text directly.", severity: "issue" });
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.click(change.getByRole("button", { name: "Comment on old line 2" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Note" }), "Generated note on a removed line.");
    await userEvent.click(screen.getByRole("button", { name: "Add note" }));
    expect(client.command).toHaveBeenLastCalledWith(expect.objectContaining({ side: "old", line: 2, endLine: 2 }));
    expect(client.command.mock.calls.at(-1)?.[0]).not.toHaveProperty("severity");
  });
  it("asks for the files when the change is over the size bound, adds up what is picked, and reads only that", async () => {
    const file = (path: string, bytes: number) => ({ path, status: "modified", bytes, binary: false, untracked: false, included: false });
    const client = stubClient({ diff: (paths) => paths ? diff() : diff({ overLimit: true, diff: "", files: [file(PATH, 300_000), file("src/widgets/large.ts", 300_000)] }) });
    show({}, client);
    const change = within(screen.getByRole("region", { name: "Change to review" }));
    const small = await change.findByRole("checkbox", { name: /demo-widget\.ts/ }), large = change.getByRole("checkbox", { name: /large\.ts/ });
    expect((change.getByRole("button", { name: "Use 0 files" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(small);
    await userEvent.click(large);
    expect(change.getByRole("status").textContent).toBe("585.9 KiB of at most 512.0 KiB picked. Pick fewer files.");
    expect((change.getByRole("button", { name: "Use 2 files" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(large);
    expect(client.query).not.toHaveBeenCalledWith(expect.objectContaining({ paths: expect.anything() }), expect.anything());
    await userEvent.click(change.getByRole("button", { name: "Use 1 file" }));
    await waitFor(() => expect(client.query).toHaveBeenCalledWith({ type: "session.review_diff", sessionId: "session-done", paths: [PATH] }, expect.anything()));
    expect(await screen.findByRole("region", { name: `Changes in ${PATH}` })).toBeTruthy();
  });
});

describe("starting and stopping a review", () => {
  const ask = async () => {
    await userEvent.click(agent().getByRole("button", { name: "Review this change" }));
    return within(screen.getByRole("dialog", { name: "Start a review" }));
  };
  it("shows what is sent and what it costs, and calls nothing on Cancel", async () => {
    const { client } = show();
    const sheet = await ask();
    const facts = within(await sheet.findByLabelText("Review to start"));
    expect(facts.getByText("Fixture Model")).toBeTruthy();
    expect(facts.getByText("1 request, about 4,200 tokens, about $0.0123")).toBeTruthy();
    expect(sheet.getByText("No work item is linked, so requirements will not be checked.")).toBeTruthy();
    expect(sheet.getByText(/one metered request to that model, counted against this session's budget/)).toBeTruthy();
    expect(document.activeElement).toBe(sheet.getByRole("button", { name: "Cancel" }));
    expect(client.query).toHaveBeenCalledWith({ type: "review.run.preview", sessionId: "session-done", target: "local" }, expect.anything());
    await userEvent.click(sheet.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(client.command).not.toHaveBeenCalled();
  });
  it("starts exactly the review that was shown, with the cost confirmed", async () => {
    const { client } = show();
    const sheet = await ask();
    await userEvent.click(await sheet.findByRole("button", { name: "Start review (about $0.0123)" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "review.run.start", sessionId: "session-done", target: "local", expectedDigest: DIGEST, confirmCost: true });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
  it("cannot start while the computer has no review model, and says where to choose it", async () => {
    show({}, stubClient({ preview: () => preview({ modelId: null, missing: ["model"] }) }));
    const sheet = await ask();
    expect(await sheet.findByText(/The review agent has no model yet\. Choose one in Moguri on your computer/)).toBeTruthy();
    expect(sheet.queryByRole("button", { name: /Start review/ })).toBeNull();
  });
  it("shows the new size and cost when the change was edited after the preview, and asks again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let cost = 0.0123;
    const client = stubClient({ preview: () => preview({ estimatedUsd: cost, inputDigest: cost === 0.0123 ? DIGEST : "f".repeat(64) }) });
    show({}, client);
    const sheet = await ask();
    client.command.mockRejectedValueOnce(new ClientError("review_input_changed", "The change, its work item or the repository rules changed since the preview. Preview again; no model was called."));
    cost = 0.5;
    await userEvent.click(await sheet.findByRole("button", { name: "Start review (about $0.0123)" }));
    expect((await sheet.findByRole("alert")).textContent).toMatch(/changed since the preview/);
    await userEvent.click(await sheet.findByRole("button", { name: "Start review (about $0.50)" }));
    expect(client.command).toHaveBeenLastCalledWith(expect.objectContaining({ expectedDigest: "f".repeat(64), confirmCost: true }));
  });
  it("offers a review of the linked pull request, and none of it for a session without one", async () => {
    const { client } = show();
    await userEvent.click(agent().getByRole("button", { name: "Review the pull request" }));
    await waitFor(() => expect(client.query).toHaveBeenCalledWith({ type: "review.run.preview", sessionId: "session-done", target: "pull-request" }, expect.anything()));
    cleanup();
    show({ session: "session-running" });
    expect(agent().queryByRole("button", { name: "Review the pull request" })).toBeNull();
  });
  it("shows a running review with a stop button in place of a start", async () => {
    const { client } = show({ runs: [run("run-1")] });
    expect(agent().getByRole("status").textContent).toMatch(/^Running by Fixture Model/);
    expect(agent().queryByRole("button", { name: "Review this change" })).toBeNull();
    await userEvent.click(agent().getByRole("button", { name: "Stop the review" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "review.run.stop", runId: "run-1" });
  });
  it("shows the last review's summary, requirements, cost and what it did not see, as advice", () => {
    show({ runs: [run("run-1", { status: "finished", findings: 1, finishedAt: "2026-01-02T10:01:00.000Z", usage: { inputTokens: 4000, outputTokens: 200, totalTokens: 4200, estimatedUsd: 0.0123, requests: 1 },
      truncation: { omittedFiles: ["big.ts"], workItemBytes: null, rulesBytes: 40_000 },
      result: { summary: "Generated summary of the change.", requirements: [{ text: "Rename the widget", status: "met", evidence: "Renamed." }, { text: "Keep the old export", status: "missing", evidence: "" }], findings: [] } })] });
    expect(agent().getByRole("status").textContent).toBe("Finished: 1 finding by Fixture Model, about $0.0123");
    expect(agent().getByText("Generated summary of the change.")).toBeTruthy();
    expect(within(agent().getByRole("list", { name: "Requirements" })).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Met Rename the widget Renamed.", "Missing Keep the old export"]);
    expect(agent().getByText("The reviewer did not see everything: 1 file only as their changed lines, the repository rules were cut.")).toBeTruthy();
    expect(agent().getByText(/they are advice, not an approval/)).toBeTruthy();
    expect(agent().getByRole("button", { name: "Review this change" })).toBeTruthy();
  });
  it("shows why a review failed", () => {
    show({ runs: [run("run-1", { status: "failed", error: "The review model answered with something that is not the expected result." })] });
    expect(agent().getByRole("status").textContent).toMatch(/^Failed by/);
    expect(agent().getByText("The review model answered with something that is not the expected result.")).toBeTruthy();
  });
});
