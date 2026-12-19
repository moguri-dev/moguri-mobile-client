import { compareSessionPriority, compareSessionPrompts, inboxAttention, matchesSessionStatuses, sessionIndicator, sessionTitle, type Attention, type PublicMessage, type QueueItem, type Session, type SessionNavigationStatus, type SessionPromptOrder, type Snapshot, type ToolCall, type UserQuestion } from "@moguri-dev/sdk";

export interface SessionRow { session: Session; project: string | null; title: string; indicator: ReturnType<typeof sessionIndicator>; needsYou: boolean }

export const needsYou = (session: Session): boolean =>
  Boolean(session.pendingQuestionId || session.pendingApproval || session.status === "waiting_input");

/** The session's project name, or null for a free chat or a project that was removed. */
export const projectName = (snapshot: Snapshot, { projectId }: Pick<Session, "projectId">): string | null =>
  snapshot.projects.find((project) => project.id === projectId)?.name ?? null;

/** What the session list shows. `project` is a project ID, "" for free chats or null for every session. */
export interface SessionFilters { query: string; statuses: readonly SessionNavigationStatus[]; project: string | null; order: SessionPromptOrder }
export const NO_FILTERS: SessionFilters = { query: "", statuses: [], project: null, order: "default" };

/** Every typed word has to appear somewhere in the text. */
export const matchesWords = (text: string, query: string): boolean => {
  const searched = text.toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => searched.includes(word));
};

/** Unarchived sessions that pass the filters, by default in the desktop's priority order: anything waiting on you first. */
export function sessionRows(snapshot: Snapshot, filters: SessionFilters = NO_FILTERS): SessionRow[] {
  const { query, statuses, project, order } = filters;
  return snapshot.sessions
    .filter((session) => session.status !== "archived" && session.archivedAt === null && (project === null || (session.projectId ?? "") === project) &&
      matchesSessionStatuses(session, snapshot, statuses) && matchesWords(`${sessionTitle(session)} ${projectName(snapshot, session) ?? ""}`, query))
    .sort((a, b) => order === "default" ? compareSessionPriority(a, b, snapshot) : compareSessionPrompts(a, b, order))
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

/** The service refuses edits to prompts that a schedule, an automation or Moguri itself queued. */
export const canEditQueued = (item: QueueItem): boolean => !item.scheduledPromptId && !item.automation && !item.lifecycle;

/** Every queued ID in its new order, as `queue.reorder` needs, with one prompt moved a place up or down. */
export function movedQueue(queue: readonly Pick<QueueItem, "id">[], id: string, offset: -1 | 1): string[] {
  const ids = queue.map((item) => item.id), from = ids.indexOf(id), to = from + offset;
  if (from < 0 || to < 0 || to >= ids.length) return ids;
  ids.splice(to, 0, ...ids.splice(from, 1));
  return ids;
}

export type ConversationItem = { kind: "message"; message: PublicMessage } | { kind: "tools"; id: string; steps: PublicMessage[] };

/** Spoken messages, with each run of tool results between them folded into one item. An assistant message's own calls repeat as those results. */
export function conversationItems(messages: readonly PublicMessage[]): ConversationItem[] {
  const items: ConversationItem[] = [];
  for (const message of messages) {
    const last = items.at(-1);
    if (message.role !== "tool") { if (message.text.trim()) items.push({ kind: "message", message }); }
    else if (last?.kind === "tools") last.steps.push(message);
    else items.push({ kind: "tools", id: message.id, steps: [message] });
  }
  return items;
}

/** What a tool did, such as its command or file, rather than the tool's name. */
export function toolSummary(step: PublicMessage): string {
  const call = step.toolCalls?.[0];
  if (!call) return "Tool step";
  const detail = ["description", "command", "file_path", "path", "pattern", "query", "url"].map((key) => call.arguments[key])
    .find((value): value is string => typeof value === "string" && value.trim() !== "");
  const line = detail?.trim().split("\n", 1)[0] ?? call.name;
  return line.length > 120 ? `${line.slice(0, 120)}…` : line;
}

export function describeTool(call: ToolCall): string {
  const args = Object.entries(call.arguments).slice(0, 4)
    .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join("\n");
  return args.length > 600 ? `${args.slice(0, 600)}…` : args;
}
