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
] as const satisfies readonly Command["type"][];

/**
 * Commands this app sends that the shipped phone gateway (up to @moguri-dev/sdk 0.32.10) still refuses with `phone_scope`.
 * moguri-sdk#54 adds `session.create` so far. The phone also needs a command that queues a prompt without the session's
 * shared draft, which that PR is adding; until its name is known, prompts go through `draft.save` and `message.send`, so a
 * draft left unsent on the computer shows in the phone's composer and is replaced by what the phone sends.
 */
export const AWAITING_GATEWAY_SCOPE = ["session.create", "queue.edit", "queue.reorder", "queue.remove"] as const satisfies readonly PhoneCommandType[];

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
  // Only the project is the phone's choice, so a new session always gets the Env, model, autonomy and budget set on the computer.
  if (command.type === "session.create") {
    const { type: _type, projectId, ...options } = command;
    if (projectId !== null && (typeof projectId !== "string" || !projectId) || Object.keys(options).length) {
      throw new PhoneScopeError("A paired phone can start a session in an existing project or a free chat, but cannot change its defaults.");
    }
  }
}
