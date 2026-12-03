import type { Command } from "@moguri-dev/sdk";

/**
 * Commands a paired phone may send. The phone gateway enforces the same list; this copy refuses out-of-scope
 * commands before they leave the device so the UI can never offer them.
 */
export const PHONE_COMMAND_TYPES = [
  "draft.save",
  "message.send",
  "queue.send-now",
  "session.stop",
  "approval.respond",
  "question.answer",
  "question.answer_batch",
  "attention.acknowledge",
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
}
