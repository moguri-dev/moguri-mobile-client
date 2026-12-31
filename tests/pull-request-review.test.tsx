import { ClientError, type Command, type ReviewNote, type ReviewPreview, type ReviewPullRequestState, type ReviewRun, type Session, type Snapshot } from "@moguri-dev/sdk";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../scripts/fake-gateway/fixtures.ts";
import { fakePanes, WORKING_DIFF } from "../scripts/fake-gateway/panes.ts";
import type { PhoneClient } from "../src/gateway/client.ts";
import { githubScope, SessionGithub } from "../src/gateway/github.ts";
import { GithubItems } from "../src/ui/panes/GithubItems.tsx";
import { PullRequestReview } from "../src/ui/panes/PullRequestReview.tsx";
import { previewNotes, reviewNotes, reviewRuns, runGaps } from "../src/ui/panes/review.ts";

const HEAD = "a".repeat(40), MOVED = "c".repeat(40), DIGEST = "e".repeat(64), PATH = "src/widgets/demo-widget.ts", LOGO = "docs/logo.png";
const OWNER = { projectId: "project-sample", pullRequest: 12 }, TARGET = { kind: "pull-request" as const, repository: "sample-owner/sample-project", number: 12, headSha: HEAD };
const BYTES = { diff: 300, files: 2048, workItem: 1024, rules: 512, total: 3884 };
const note = (id: string, change: Partial<ReviewNote> = {}): ReviewNote => ({ id, sessionId: null, projectId: "project-sample", target: TARGET, path: PATH, side: "new", line: 2, endLine: 2,
  anchor: { before: [], text: ["  const name = \"demo\";"], after: [] }, body: `Generated note ${id}.`, author: { kind: "review-agent", runId: "run-1" }, requirement: null, severity: "issue", state: "open",
  sentMessageId: null, githubCommentId: null, createdAt: "2026-01-02T10:00:00.000Z", updatedAt: "2026-01-02T10:00:00.000Z", ...change });
const run = (id: string, change: Partial<ReviewRun> = {}): ReviewRun => ({ id, sessionId: null, projectId: "project-sample", target: TARGET, status: "running", modelId: "fixture-model", providerId: "fixture-cloud", inputDigest: DIGEST,
  inputBytes: BYTES, truncation: { omittedFiles: [], workItemBytes: null, rulesBytes: null }, result: null, findings: 0, dropped: 0, noteIds: [], usage: null, error: null, startedAt: "2026-01-02T10:00:00.000Z", finishedAt: null, ...change });
const pull = (change: Partial<ReviewPullRequestState> = {}): ReviewPullRequestState => ({ repository: "sample-owner/sample-project", number: 12, state: "open", draft: false, headSha: HEAD, headRef: "demo-rename", baseRef: "main",
  fork: null, diagnostic: null, send: { sessionIds: ["session-done"], reason: null }, ...change });
const preview = (change: Partial<ReviewPreview> = {}): ReviewPreview => ({ type: "review.run.preview", target: TARGET, modelId: "fixture-model", inputDigest: DIGEST, inputBytes: BYTES,
  truncation: { omittedFiles: [], unseenFiles: [LOGO], workItemBytes: null, rulesBytes: null }, missing: ["files"], requests: 1, estimatedTokens: 5200, estimatedUsd: 0.0156, pullRequest: pull(),
  workItems: [{ kind: "issue", title: "The sample widget has an old name", url: null }], skippedWorkItems: ["other-owner/other-project#3: it belongs to another owner, so it is not read."], ...change });
const diff = (change: Record<string, unknown> = {}) => ({ type: "review.diff", target: TARGET, totalBytes: 400, overLimit: false, diff: `${WORKING_DIFF}diff --git a/${LOGO} b/${LOGO}\nGitHub shows no text diff.\n`,
  files: [{ path: PATH, status: "modified", bytes: 300, binary: false, untracked: false, included: true }, { path: LOGO, status: "added", bytes: 100, binary: true, untracked: false, included: true }], ...change });

interface Answers { pull?: () => ReviewPullRequestState; preview?: (paths?: string[]) => ReviewPreview; diff?: (paths?: string[]) => unknown }
function stubClient(answers: Answers = {}, protocol: number | null = 146) {
  const panes = fakePanes(() => {});
  return {
    getLink: () => ({ attempting: false, retrying: false, retryAt: null, snapshotAt: null, computerProtocol: protocol }),
    command: vi.fn(async (_command: Command) => ({})),
    query: vi.fn(async (query: { type: string; paths?: string[] }) => {
      if (query.type === "review.run.preview") return (answers.preview ?? (() => preview()))(query.paths);
      if (query.type === "review.diff") return (answers.diff ?? (() => diff()))(query.paths);
      if (query.type === "review.notes") return { type: "review.notes", notes: [], runs: [], pullRequest: (answers.pull ?? pull)() };
      return panes.read(query as never);
    }),
  };
}
function show(change: { notes?: ReviewNote[]; runs?: ReviewRun[]; session?: Partial<Session> } & Answers = {}, client = stubClient(change)) {
  const snapshot = fixtureSnapshot(), session = snapshot.sessions.find((entry) => entry.id === "session-done")!;
  Object.assign(snapshot, { reviewNotes: change.notes ?? [], reviewRuns: change.runs ?? [] });
  Object.assign(session, change.session);
  render(<PullRequestReview client={client as unknown as PhoneClient} snapshot={snapshot} projectId="project-sample" number={12} />);
  return { client, snapshot, session };
}
const agent = () => within(screen.getByRole("region", { name: "Review agent" }));
const notes = () => within(screen.getByRole("region", { name: "Review notes" }));
const ask = async () => {
  await waitFor(() => expect((agent().getByRole("button", { name: "Review this pull request" }) as HTMLButtonElement).disabled).toBe(false));
  await userEvent.click(agent().getByRole("button", { name: "Review this pull request" }));
  return within(screen.getByRole("dialog", { name: "Start a review" }));
};

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.open = false; };
});
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("notes and runs of a pull request", () => {
  it("keeps them apart from a chat's, from another project's and from another pull request's", () => {
    const chat = { sessionId: "session-done" }, own = { reviewNotes: [note("own"), note("project", { projectId: "project-garden" }), note("number", { target: { ...TARGET, number: 13 } })], reviewRuns: [run("own")] };
    const snapshot = { reviewNotes: [...own.reviewNotes, { ...note("chat"), sessionId: "session-done", projectId: undefined } as unknown as ReviewNote], reviewRuns: own.reviewRuns };
    expect(reviewNotes(snapshot, OWNER).map((entry) => entry.id)).toEqual(["own"]);
    expect(reviewNotes(snapshot, chat).map((entry) => entry.id)).toEqual(["chat"]);
    expect(reviewRuns(snapshot, OWNER).map((entry) => entry.id)).toEqual(["own"]);
    expect(reviewRuns(snapshot, chat)).toEqual([]);
  });
  it("says apart what was cut, what was not picked and what GitHub does not show", () => {
    expect(previewNotes(preview({ truncation: { omittedFiles: ["big.ts", "other.ts"], unseenFiles: [LOGO], workItemBytes: null, rulesBytes: null } }), ["big.ts"])).toEqual([
      "Skipped as a work item: other-owner/other-project#3: it belongs to another owner, so it is not read.", "Not sent in full, over the size bound: big.ts.", "Left out, because you did not pick them: other.ts.",
      `Not reviewed, because GitHub shows no text change for them: ${LOGO}.`]);
    expect(runGaps(run("r", { truncation: { omittedFiles: ["a.ts", "b.ts"], unseenFiles: [LOGO], workItemBytes: null, rulesBytes: null } })))
      .toBe("The reviewer did not see everything: 2 files left out or only as their changed lines, 1 file without a text change on GitHub.");
    expect(runGaps(run("r"))).toBeNull();
  });
});

describe("the review of a pull request", () => {
  it("shows state, draft, fork, branches and commit, and the change without a way to write a note", async () => {
    show({ pull: () => pull({ draft: true, fork: "sample-fork/sample-project" }) });
    expect((await screen.findByLabelText("Pull request state")).textContent).toBe("OpenDraftFork demo-rename into main at aaaaaaa");
    expect(screen.getByText("It comes from the fork sample-fork/sample-project.")).toBeTruthy();
    expect(await screen.findByRole("region", { name: `Changes in ${PATH}` })).toBeTruthy();
    expect(screen.getByText("GitHub shows no text change for this file.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Comment on/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /remove|delete|edit/i })).toBeNull();
  });
  it("offers no review of a merged pull request and keeps its notes and earlier reviews readable", async () => {
    show({ notes: [note("one")], runs: [run("old", { status: "finished", findings: 1, startedAt: "2026-01-01T10:00:00.000Z" }), run("new", { status: "failed", error: "Generated failure." })], pull: () => pull({ state: "merged" }) });
    expect(await agent().findByText(/^This pull request is merged, so it is not reviewed\./)).toBeTruthy();
    expect(agent().queryByRole("button", { name: "Review this pull request" })).toBeNull();
    expect(agent().getByRole("status").textContent).toMatch(/^Failed by/);
    expect(agent().getByText("Generated failure.")).toBeTruthy();
    expect(within(agent().getByRole("list", { name: "Earlier reviews", hidden: true })).getAllByRole("listitem", { hidden: true })[0]!.textContent).toMatch(/^Finished: 1 finding by Fixture Model/);
    expect(notes().getByText(`${PATH}:2`)).toBeTruthy();
  });
  it("shows why GitHub could not be read, keeps the notes, and reads again on request", async () => {
    let offline = true;
    const { client } = show({ notes: [note("one")], pull: () => offline ? pull({ state: "unknown", headSha: null, headRef: null, baseRef: null, diagnostic: "GitHub could not be reached.", send: { sessionIds: [], reason: "GitHub could not be read." } }) : pull() });
    expect((await screen.findByRole("alert")).textContent).toBe("GitHub could not be reached.");
    expect(screen.getByLabelText("Pull request state").textContent).toBe("State unknown");
    expect(notes().getByText("GitHub could not be read.")).toBeTruthy();
    expect(client.query).toHaveBeenCalledOnce();
    offline = false;
    await userEvent.click(screen.getByRole("button", { name: "Read the pull request again" }));
    expect(await agent().findByRole("button", { name: "Review this pull request" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("shows the computer's refusal when the pull request cannot be read at all", async () => {
    show({ pull: () => { throw new ClientError("review_pr_missing", "sample-owner/sample-project has no pull request #12."); } });
    expect((await screen.findByRole("alert")).textContent).toContain("has no pull request #12.");
    expect((agent().getByRole("button", { name: "Review this pull request" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("shows files, size, work items used and skipped, model and cost before it starts anything", async () => {
    const { client } = show(), sheet = await ask(), facts = within(await sheet.findByLabelText("Review to start"));
    await sheet.findByText("2 changed files");
    expect([...document.querySelectorAll(".facts dt")].map((name) => name.textContent)).toEqual(["Change", "Files", "Work items", "Reviewer", "Sent", "Cost"]);
    expect(facts.getByText("Pull request #12 at aaaaaaa")).toBeTruthy();
    expect(facts.getByText("The sample widget has an old name")).toBeTruthy();
    expect(facts.getByText("1 request, about 5,200 tokens, about $0.0156")).toBeTruthy();
    expect(sheet.getByText(/^Skipped as a work item: other-owner/)).toBeTruthy();
    expect(sheet.getByText(/counted against your profile's budget, not a chat's/)).toBeTruthy();
    expect(client.command).not.toHaveBeenCalled();
    await userEvent.click(sheet.getByRole("button", { name: "Start review (about $0.0156)" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "review.run.start", ...OWNER, expectedHeadSha: HEAD, expectedDigest: DIGEST, confirmCost: true });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
  it("lets the user pick files when the change is over the limit, and previews and starts only those", async () => {
    const { client } = show({ diff: (paths) => paths ? diff() : diff({ overLimit: true, diff: "" }), preview: (paths) => {
      if (!paths) throw new ClientError("review_diff_limit", "This pull request is larger than 512 KiB of diff. Pick the files to review; nothing was cut silently.");
      return preview({ truncation: { omittedFiles: [LOGO], workItemBytes: null, rulesBytes: null } });
    } });
    const sheet = await ask();
    expect((await sheet.findByRole("alert")).textContent).toContain("larger than 512 KiB");
    expect(sheet.queryByRole("button", { name: /^Start review/ })).toBeNull();
    await userEvent.click(await sheet.findByRole("checkbox", { name: /demo-widget\.ts/ }));
    expect((sheet.getByRole("checkbox", { name: /logo\.png/ }) as HTMLInputElement).disabled).toBe(true);
    await userEvent.click(sheet.getByRole("button", { name: "Use 1 file" }));
    await userEvent.click(await sheet.findByRole("button", { name: /^Start review/ }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ paths: [PATH], confirmCost: true }));
  });
  it("shows the new commit's preview after the head moved, and starts at that commit only when asked again", async () => {
    let head = HEAD;
    const { client } = show({ pull: () => pull({ headSha: head }), preview: () => preview({ target: { ...TARGET, headSha: head } }) }), sheet = await ask();
    await sheet.findByRole("button", { name: /^Start review/ });
    client.command.mockRejectedValueOnce(new ClientError("review_head_moved", "The pull request got new commits since the preview."));
    head = MOVED;
    await userEvent.click(sheet.getByRole("button", { name: /^Start review/ }));
    expect((await sheet.findByRole("alert")).textContent).toContain("got new commits");
    expect(await sheet.findByText("Pull request #12 at ccccccc")).toBeTruthy();
    expect(client.command).toHaveBeenCalledOnce();
    await userEvent.click(sheet.getByRole("button", { name: /^Start review/ }));
    expect(client.command).toHaveBeenLastCalledWith(expect.objectContaining({ expectedHeadSha: MOVED }));
  });
  it("stops a running review by its run alone, and says when a review read another commit", async () => {
    const { client } = show({ runs: [run("run-1")], pull: () => pull({ headSha: MOVED }) });
    expect(await agent().findByText("This review read commit aaaaaaa. The pull request is on another commit now.")).toBeTruthy();
    await userEvent.click(agent().getByRole("button", { name: "Stop the review" }));
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "review.run.stop", runId: "run-1" });
  });
  it("resolves and reopens a note of the pull request", async () => {
    const { client } = show({ notes: [note("one"), note("two", { state: "resolved" }), note("three", { state: "outdated", line: 9, endLine: 9 })] });
    expect(notes().getByText("Outdated: written on another commit")).toBeTruthy();
    await userEvent.click(notes().getByRole("button", { name: `Resolve the note on ${PATH}:2` }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "review.note.resolve", ...OWNER, noteId: "one", resolved: true });
    await userEvent.click(notes().getByRole("button", { name: "Reopen" }));
    expect(client.command).toHaveBeenLastCalledWith({ type: "review.note.resolve", ...OWNER, noteId: "two", resolved: false });
  });
  it("sends the open notes to the chosen eligible chat at that chat's queue revision", async () => {
    const { client, snapshot } = show({ notes: [note("one"), note("two", { state: "sent", sentSessionId: "session-done" })], pull: () => pull({ send: { sessionIds: ["session-done", "session-running"], reason: null } }) });
    expect(notes().getByText("Review agent, sent to Tidy the demo README")).toBeTruthy();
    expect(await notes().findByText(/They go to the chat "Tidy the demo README"/)).toBeTruthy();
    await userEvent.selectOptions(notes().getByRole("combobox", { name: "Send to" }), "Draft release notes");
    await userEvent.click(notes().getByRole("button", { name: "Steer with 1 note" }));
    const chat = (snapshot as Snapshot).sessions.find((entry) => entry.id === "session-running")!;
    expect(client.command).toHaveBeenCalledExactlyOnceWith({ type: "review.notes.send", ...OWNER, sessionId: "session-running", noteIds: ["one"], delivery: "steer", expectedRevision: chat.queueRevision });
  });
  it("says why no chat can take the notes, and shows a refused send", async () => {
    show({ notes: [note("one")], pull: () => pull({ send: { sessionIds: [], reason: "No chat owns the branch demo-rename or is linked to it." } }) });
    expect(await notes().findByText("No chat owns the branch demo-rename or is linked to it.")).toBeTruthy();
    expect(notes().queryByRole("button", { name: /Send|Steer|Queue/ })).toBeNull();
    cleanup();
    show({ notes: [note("one")], session: { readOnly: true } as Partial<Session> });
    expect(await notes().findByText("The chat of this pull request takes no prompts, so these notes cannot be sent.")).toBeTruthy();
    cleanup();
    const { client } = show({ notes: [note("one")] });
    client.command.mockRejectedValueOnce(new ClientError("review_send_chat", "This chat neither owns the pull request's branch nor is linked to it. Nothing was sent."));
    await userEvent.click(await notes().findByRole("button", { name: "Send 1 note to the agent" }));
    expect(notes().getByRole("alert").textContent).toContain("Nothing was sent.");
  });
});

describe("the project's pull request list", () => {
  const openPull = async (protocol: number | null) => {
    const client = stubClient({}, protocol) as unknown as PhoneClient, snapshot = fixtureSnapshot(), session = snapshot.sessions.find((entry) => entry.id === "session-running")!;
    render(<GithubItems github={new SessionGithub(client, githubScope(session)!)} session={session} snapshot={snapshot} kind="pull" onOpenSession={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: /Rename the sample widget/ }));
    await screen.findByRole("region", { name: "Pull request 12" });
    return client;
  };
  it("opens the review of a pull request the session is not linked to, and goes back", async () => {
    const client = await openPull(146);
    await userEvent.click(screen.getByRole("button", { name: "Review with the agent" }));
    expect(await screen.findByRole("region", { name: "Review of pull request 12" })).toBeTruthy();
    expect(client.query).toHaveBeenCalledWith({ type: "review.notes", ...OWNER }, expect.anything());
    await userEvent.click(screen.getByRole("button", { name: "‹ Pull request #12" }));
    expect(await screen.findByRole("region", { name: "Pull request 12" })).toBeTruthy();
  });
  it("says that a computer with an older Moguri needs an update, and offers no review", async () => {
    await openPull(145);
    expect(screen.queryByRole("button", { name: "Review with the agent" })).toBeNull();
    expect(screen.getByText(/needs a newer Moguri on your computer\. Update it there\./)).toBeTruthy();
  });
});
