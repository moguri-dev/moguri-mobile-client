import { interruptedSessions, limitContinuesAtReset, limitResumeRefusal, sessionTitle, type HarnessLimit, type Session, type Snapshot } from "@moguri-dev/sdk";
import type { PhoneClient } from "../gateway/client.ts";

/** Whether chats continue by themselves at a reset unless a chat says otherwise: the setting on the computer. */
export const continuesByDefault = (snapshot: Pick<Snapshot, "settings">): boolean => snapshot.settings.values.interactions?.continueAfterLimit !== false;

export interface LimitChoice {
  /** The chat continues by itself when the limit resets. */
  automatic: boolean;
  /** Why it cannot, in the computer's words, or null when it can be chosen. */
  refusal: string | null;
  /** When the limit resets and when the chat would continue, as the computer recorded them. */
  resetsAt: string | null; resumeAt: string | null;
}
export function limitChoice(snapshot: Pick<Snapshot, "settings">, limit: HarnessLimit): LimitChoice {
  return { automatic: limitContinuesAtReset(limit, continuesByDefault(snapshot)), refusal: limitResumeRefusal(limit), resetsAt: limit.resetsAt, resumeAt: limit.resumeAt };
}

/** Chats a usage limit stopped that do not continue by themselves yet, split by whether they can. */
export function limitStopped(snapshot: Pick<Snapshot, "sessions" | "settings">): { waiting: Session[]; canContinue: Session[] } {
  const waiting = interruptedSessions(snapshot.sessions).filter((session) => session.interruption?.limit);
  return { waiting, canContinue: waiting.filter((session) => { const { automatic, refusal } = limitChoice(snapshot, session.interruption!.limit!); return !automatic && !refusal; }) };
}

export interface ContinueAllResult { changed: string[]; skipped: { sessionId: string; title: string; reason: string }[] }
/**
 * Turns continue at reset on for every chat a usage limit stopped, one command per chat as the SDK's `continueAllAtReset` does. A chat
 * that cannot continue by itself is skipped with the computer's reason; one that already continues is left alone.
 */
export async function continueAllAtReset(client: Pick<PhoneClient, "command">, snapshot: Pick<Snapshot, "sessions" | "settings">): Promise<ContinueAllResult> {
  const result: ContinueAllResult = { changed: [], skipped: [] };
  for (const session of limitStopped(snapshot).waiting) {
    const { automatic, refusal } = limitChoice(snapshot, session.interruption!.limit!);
    if (automatic) continue;
    if (refusal) { result.skipped.push({ sessionId: session.id, title: sessionTitle(session), reason: refusal }); continue; }
    try {
      await client.command({ type: "session.limit.continue_at_reset", sessionId: session.id, automatic: true });
      result.changed.push(session.id);
    } catch (failure) {
      console.error("Continue at reset could not be turned on for a chat.", failure);
      result.skipped.push({ sessionId: session.id, title: sessionTitle(session), reason: failure instanceof Error && failure.message ? failure.message : "The choice could not be saved." });
    }
  }
  return result;
}
export function continueAllText({ changed, skipped }: ContinueAllResult): string {
  const chats = (count: number) => `${count} chat${count === 1 ? "" : "s"}`;
  return [changed.length ? `${chats(changed.length)} will continue when the limit resets.` : skipped.length ? "No chat was changed." : "Every chat that can continue at its reset already does.",
    ...skipped.map((entry) => `${entry.title}: ${entry.reason}`)].join(" ");
}

/** A time of today as a time, any other day with its date. */
export const resetTime = (value: string, now = new Date()): string => {
  const date = new Date(value);
  return date.toDateString() === now.toDateString() ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
};
