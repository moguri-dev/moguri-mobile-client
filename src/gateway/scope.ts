import { phoneQueryViolation, phoneScopeViolation, type Command, type PHONE_COMMAND_TYPES } from "@moguri-dev/sdk";

export type PhoneCommand = Extract<Command, { type: (typeof PHONE_COMMAND_TYPES)[number] }>;

export class PhoneScopeError extends Error {
  readonly code = "phone_scope";
  constructor(message: string) { super(message); }
}
type Request = { type: string } & Record<string, unknown>;

/** The gateway enforces the same SDK rules; checking here keeps an out-of-scope request from leaving the phone. */
export function assertPhoneCommand(command: Request): asserts command is PhoneCommand {
  const violation = phoneScopeViolation(command);
  if (violation) throw new PhoneScopeError(violation);
}
export function assertPhoneQuery(query: Request): void {
  const violation = phoneQueryViolation(query);
  if (violation) throw new PhoneScopeError(violation);
}
