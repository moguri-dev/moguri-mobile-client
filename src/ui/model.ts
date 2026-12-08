import { compareSessionPriority, inboxAttention, sessionIndicator, sessionTitle, type Attention, type Session, type Snapshot, type ToolCall, type UserQuestion } from "@moguri-dev/sdk";

export interface SessionRow { session: Session; project: string | null; title: string; indicator: ReturnType<typeof sessionIndicator>; needsYou: boolean }

export const needsYou = (session: Session): boolean =>
  Boolean(session.pendingQuestionId || session.pendingApproval || session.status === "waiting_input");

/** The session's project name, or null for a free chat or a project that was removed. */
export const projectName = (snapshot: Snapshot, { projectId }: Pick<Session, "projectId">): string | null =>
  snapshot.projects.find((project) => project.id === projectId)?.name ?? null;

/** Unarchived sessions in the desktop's priority order: anything waiting on you first. */
export function sessionRows(snapshot: Snapshot): SessionRow[] {
  return snapshot.sessions
    .filter((session) => session.status !== "archived" && session.archivedAt === null)
    .sort((a, b) => compareSessionPriority(a, b, snapshot))
    .map((session) => ({ session, project: projectName(snapshot, session), title: sessionTitle(session), indicator: sessionIndicator(session, snapshot), needsYou: needsYou(session) }));
}

export interface InboxEntry { attention: Attention; session: Session | null; project: string | null; title: string }

export function inboxEntries(snapshot: Snapshot): InboxEntry[] {
  const sessions = new Map(snapshot.sessions.map((session) => [session.id, session]));
  return inboxAttention(snapshot.attention).map((attention) => {
    const session = attention.sessionId ? sessions.get(attention.sessionId) ?? null : null;
    return { attention, session, project: session && projectName(snapshot, session), title: session ? sessionTitle(session) : "Moguri" };
  });
}

/** Open questions for one session; a batch is answered together, so its questions stay grouped in ask order. */
export function openQuestions(snapshot: Snapshot, sessionId: string): UserQuestion[] {
  return snapshot.questions.filter((question) => question.sessionId === sessionId && question.status === "open")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export const isBusy = (session: Session): boolean => session.turnId !== null && (session.status === "running" || session.status === "stopping");

export function describeTool(call: ToolCall): string {
  const args = Object.entries(call.arguments).slice(0, 4)
    .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join("\n");
  return args.length > 600 ? `${args.slice(0, 600)}…` : args;
}
