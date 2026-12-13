import type { Command } from "@moguri-dev/sdk";

/**
 * Commands a paired phone may send. The phone gateway enforces the same list; this copy refuses out-of-scope
 * commands before they leave the device so the UI can never offer them.
 */
export const PHONE_COMMAND_TYPES = [
  "session.create",
  "draft.save",
  "message.send",
  "queue.send-now",
  "queue.edit",
  "queue.reorder",
  "queue.remove",
  "session.stop",
  "approval.respond",
  "question.answer",
  "question.answer_batch",
  "attention.acknowledge",
  "terminal.open",
  "terminal.close",
] as const satisfies readonly Command["type"][];

export type PhoneCommandType = (typeof PHONE_COMMAND_TYPES)[number];
export type PhoneCommand = Extract<Command, { type: PhoneCommandType }>;

export class PhoneScopeError extends Error {
  readonly code = "phone_scope";
  constructor(message: string) { super(message); }
}

const allowed = new Set<string>(PHONE_COMMAND_TYPES);

export function assertPhoneCommand(command: { type: string } & Record<string, unknown>): asserts command is PhoneCommand {
  if (!allowed.has(command.type)) {
    throw new PhoneScopeError(`A paired phone cannot send "${command.type}". Use Moguri on your computer for that.`);
  }
  // Remembering an approval would write a lasting permission rule, which a phone may never change.
  if (command.type === "approval.respond" && command.remember !== undefined) {
    throw new PhoneScopeError("A paired phone can allow or deny one tool call, but cannot save a permission rule.");
  }
  if (command.type === "queue.edit" && command.attachments !== undefined) {
    throw new PhoneScopeError("A paired phone can edit the text of a queued prompt, but cannot change its attachments.");
  }
  // A phone terminal always opens in the session's own folder.
  if (command.type === "terminal.open" && (command.root !== undefined || command.scriptId !== undefined)) {
    throw new PhoneScopeError("A paired phone can open a terminal in the session's folder, but cannot choose another folder or a script.");
  }
  // Only the project is the phone's choice, so a new session always gets the Env, model, autonomy and budget set on the computer.
  if (command.type === "session.create") {
    const { type: _type, projectId, ...options } = command;
    if (projectId !== null && (typeof projectId !== "string" || !projectId) || Object.keys(options).length) {
      throw new PhoneScopeError("A paired phone can start a session in an existing project or a free chat, but cannot change its defaults.");
    }
  }
}
