// @vitest-environment node
import type { Session } from "@moguri-dev/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fixtureSnapshot, session as fixtureSession } from "../scripts/fake-gateway/fixtures.ts";
import type { FakeGateway } from "../scripts/fake-gateway/server.ts";
import type { PhoneClient } from "../src/gateway/client.ts";
import { NO_FILTERS, sessionRows } from "../src/ui/model.ts";
import { archiveCommand, deleteCommand, isArchived, lifecycleReview, runningWarning } from "../src/ui/session-lifecycle.ts";
import { connectedPhone } from "./support.ts";

/** The fixture profile with a generated side chat under the finished session, and a subsession under that. */
function withAttached() {
  const snapshot = fixtureSnapshot();
  snapshot.sessions.push(fixtureSession("session-side", "Generated side chat", { kind: "side", parentSessionId: "session-done" }),
    fixtureSession("session-nested", "Generated subsession", { parentSessionId: "session-side", status: "running", turnId: "turn-n" }));
  return snapshot;
}

describe("what archiving or deleting a session takes with it", () => {
  it("is the session alone when nothing is attached and nothing runs", () => {
    const snapshot = fixtureSnapshot(), review = lifecycleReview(snapshot, "session-done")!;
    expect(review).toMatchObject({ session: { id: "session-done" }, attached: [], running: [] });
    expect(runningWarning(review, "delete")).toBeNull();
    expect(archiveCommand(snapshot, review, false)).toEqual({ type: "session.archive", sessionId: "session-done" });
    expect(deleteCommand(snapshot, review, false)).toEqual({ type: "session.delete", sessionId: "session-done", expectedRevision: review.session.revision, confirm: true });
  });
  it("is null for a session that is gone", () => {
    expect(lifecycleReview(fixtureSnapshot(), "session-missing")).toBeNull();
  });
  it("takes the attached sessions along, bound to the tree that was shown, and warns about work it stops", () => {
    const snapshot = withAttached(), review = lifecycleReview(snapshot, "session-done")!;
    expect(review.attached.map((entry) => entry.id)).toEqual(["session-side", "session-nested"]);
    expect(runningWarning(review, "archive")).toBe('"Generated subsession" is still running. Archiving stops its current work.');
    const expected = [{ sessionId: "session-nested", parentSessionId: "session-side" }, { sessionId: "session-side", parentSessionId: "session-done" }];
    expect(archiveCommand(snapshot, review, true)).toEqual({ type: "session.archive", sessionId: "session-done", children: { action: "archive", expected }, confirmRunning: true });
    expect(deleteCommand(snapshot, review, true)).toEqual({ type: "session.delete", sessionId: "session-done", expectedRevision: 1, confirm: true, children: { action: "delete", expected }, confirmRunning: true });
  });
  it("counts a turn that waits for an answer or an approval as running work", () => {
    const snapshot = fixtureSnapshot();
    expect(runningWarning(lifecycleReview(snapshot, "session-question")!, "delete")).toBe('"Rename the sample widget" is still running. Deleting stops its current work.');
    expect(lifecycleReview(snapshot, "session-approval")!.running).toHaveLength(1);
  });
  it("lists archived sessions only under the archived filter", () => {
    const snapshot = fixtureSnapshot(), done = snapshot.sessions.find((entry) => entry.id === "session-done")!;
    Object.assign(done, { status: "archived", archivedAt: "2026-01-02T10:00:00.000Z" });
    expect(isArchived(done)).toBe(true);
    expect(sessionRows(snapshot).map((row) => row.session.id)).not.toContain("session-done");
    expect(sessionRows(snapshot, { ...NO_FILTERS, archived: true }).map((row) => row.session.id)).toEqual(["session-done"]);
    expect(sessionRows(snapshot, { ...NO_FILTERS, archived: true, query: "widget" })).toEqual([]);
  });
});

describe("archive, restore, delete and continue through the gateway", () => {
  let gateway: FakeGateway, client: PhoneClient, close: () => Promise<void>;
  beforeEach(async () => { ({ gateway, client, close } = await connectedPhone()); });
  afterEach(() => close());
  const session = (id: string): Session | undefined => gateway.snapshot().sessions.find((entry) => entry.id === id);
  const review = (id: string) => lifecycleReview(client.getState().snapshot!, id)!;
  const archive = (id: string, stops = false) => client.command(archiveCommand(client.getState().snapshot!, review(id), stops));
  const remove = (id: string, stops = false) => client.command(deleteCommand(client.getState().snapshot!, review(id), stops));

  it("archives a session, which stays in the phone's snapshot, and restores it", async () => {
    await archive("session-done");
    expect(session("session-done")).toMatchObject({ status: "archived", archivedAt: expect.any(String) });
    expect(client.getState().snapshot?.sessions.find((entry) => entry.id === "session-done")?.status).toBe("archived");
    await client.command({ type: "session.restore", sessionId: "session-done" });
    expect(session("session-done")).toMatchObject({ status: "idle", archivedAt: null });
    await expect(client.command({ type: "session.restore", sessionId: "session-done" })).rejects.toMatchObject({ code: "not_archived" });
  });

  it("refuses to stop running work until that was confirmed, and changes nothing", async () => {
    await expect(archive("session-running")).rejects.toMatchObject({ code: "session_running", message: expect.stringContaining('"Draft release notes" is still running. Archiving stops its current work.') });
    await expect(remove("session-running")).rejects.toMatchObject({ code: "session_running" });
    expect(session("session-running")).toMatchObject({ status: "running", turnId: "turn-r" });
    await archive("session-running", true);
    expect(session("session-running")).toMatchObject({ status: "archived", turnId: null });
  });

  it("deletes a session only with the confirmation, at its exact revision", async () => {
    await expect(client.command({ type: "session.delete", sessionId: "session-done", expectedRevision: 1 } as never)).rejects.toMatchObject({ code: "phone_scope" });
    await expect(client.command({ type: "session.delete", sessionId: "session-done", expectedRevision: 1, confirm: true, skipCleanup: true })).rejects.toMatchObject({ code: "phone_scope" });
    expect(gateway.commands).toHaveLength(0);
    const stale = deleteCommand(client.getState().snapshot!, review("session-done"), false);
    gateway.touchSession("session-done");
    await expect(client.command(stale)).rejects.toMatchObject({ code: "revision_conflict" });
    expect(session("session-done")).toBeDefined();
    await client.refreshNow();
    await remove("session-done");
    expect(session("session-done")).toBeUndefined();
    expect(client.getState().snapshot?.sessions.some((entry) => entry.id === "session-done")).toBe(false);
  });

  it("keeps the session when the project's cleanup script fails", async () => {
    gateway.failCleanup(true);
    await expect(remove("session-done")).rejects.toMatchObject({ code: "cleanup_failed" });
    expect(session("session-done")).toBeDefined();
  });

  it("archives and deletes the attached sessions with it, and refuses a tree that changed", async () => {
    const { id: side } = await client.command({ type: "session.side", sessionId: "session-done" });
    await expect(client.command({ type: "session.archive", sessionId: "session-done" })).rejects.toMatchObject({ code: "session_children_review" });
    const before = archiveCommand(client.getState().snapshot!, review("session-done"), false);
    const { id: second } = await client.command({ type: "session.side", sessionId: "session-done" });
    await expect(client.command(before)).rejects.toMatchObject({ code: "session_children_stale" });
    await archive("session-done");
    expect([session("session-done")?.status, session(side!)?.status, session(second!)?.status]).toEqual(["archived", "archived", "archived"]);
    await remove("session-done");
    expect([session("session-done"), session(side!), session(second!)]).toEqual([undefined, undefined, undefined]);
  });

  it("continues interrupted work once, and cannot dismiss the reminder", async () => {
    await expect(client.command({ type: "session.continue", sessionId: "session-done" })).rejects.toMatchObject({ code: "not_interrupted" });
    gateway.interrupt("session-running");
    await client.refreshNow();
    expect(client.getState().snapshot?.sessions.find((entry) => entry.id === "session-running")?.interruption).toMatchObject({ cause: "shutdown", turnId: "turn-r" });
    await expect(client.command({ type: "session.interruption.dismiss", sessionId: "session-running" })).rejects.toMatchObject({ code: "phone_scope" });
    await client.command({ type: "session.continue", sessionId: "session-running" });
    expect(session("session-running")).toMatchObject({ status: "running", turnId: "turn-r" });
    expect(session("session-running")?.interruption).toBeUndefined();
  });
});
