import { runningSessionNames, runningSessions, sessionChildBindings, sessionSubtree, type Session, type SessionChildrenReview, type Snapshot } from "@moguri-dev/sdk";
import type { PhoneCommand } from "../gateway/scope.ts";

export type LifecycleAction = "archive" | "delete";
/** What archiving or deleting a session takes with it, as the snapshot shows it now. */
export interface LifecycleReview {
  session: Session;
  /** The sessions attached to it at any depth, such as side chats. They are archived or deleted with it. */
  attached: Session[];
  /** Sessions of the tree whose current work the action stops. The computer refuses the action until the user has confirmed that. */
  running: Session[];
}

export const isArchived = (session: Pick<Session, "status" | "archivedAt">): boolean => session.status === "archived" || session.archivedAt !== null;

/** Null when the session is no longer in the snapshot. */
export function lifecycleReview(snapshot: Pick<Snapshot, "sessions" | "jobs">, sessionId: string): LifecycleReview | null {
  const [session, ...attached] = sessionSubtree(snapshot.sessions, sessionId);
  if (!session) return null;
  return { session, attached, running: runningSessions(snapshot.sessions, snapshot.jobs ?? [], [sessionId]) };
}

/** The attached sessions get the same action, bound to the exact tree that was shown. */
const children = (snapshot: Pick<Snapshot, "sessions">, review: LifecycleReview, action: LifecycleAction): { children?: SessionChildrenReview } =>
  review.attached.length ? { children: { action, expected: sessionChildBindings(snapshot.sessions, review.session.id) } } : {};

/** `stops` says the user was told that running work stops. Archiving can be undone, so it is not bound to a revision. */
export function archiveCommand(snapshot: Pick<Snapshot, "sessions">, review: LifecycleReview, stops: boolean): PhoneCommand {
  return { type: "session.archive", sessionId: review.session.id, ...children(snapshot, review, "archive"), ...(stops ? { confirmRunning: true as const } : {}) };
}

/** Only for a deletion the user has just confirmed, at the revision that was on screen. A phone never skips the project's cleanup script. */
export function deleteCommand(snapshot: Pick<Snapshot, "sessions">, review: LifecycleReview, stops: boolean): PhoneCommand {
  return { type: "session.delete", sessionId: review.session.id, expectedRevision: review.session.revision, confirm: true, ...children(snapshot, review, "delete"), ...(stops ? { confirmRunning: true as const } : {}) };
}

/** The warning every client shows before an action stops running work, in the computer's words. */
export function runningWarning(review: LifecycleReview, action: LifecycleAction): string | null {
  const { running } = review, one = running.length === 1;
  return running.length ? `${runningSessionNames(running)} ${one ? "is" : "are"} still running. ${action === "archive" ? "Archiving" : "Deleting"} stops ${one ? "its" : "their"} current work.` : null;
}

export const attachedCount = (count: number): string => `${count} attached ${count === 1 ? "session" : "sessions"}`;
