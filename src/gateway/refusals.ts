/**
 * The computer's refusals in a phone's words. A code that is not listed keeps the service's own message, which already names the
 * limit or the rule, such as `file_limit`, `attachment_upload` and `phone_scope`.
 */
/** The computer says what has to be inspected or resumed first, and a phone can do neither. */
const ON_COMPUTER = (message: string): string => `${message} That needs Moguri on your computer.`;
const REFUSALS: Record<string, string | ((message: string) => string)> = {
  revision_conflict: "This changed on your computer or another device first. Nothing was applied. Check what is shown now and choose again.",
  turn_active: "The session is working. Stop it or wait for it to finish, then change its options.",
  model_unavailable: "That model is disabled or no longer available on your computer. Nothing was selected in its place. Pick another model.",
  model_env: "That model is not offered where this session runs. Pick another model, or another place to run.",
  model_thinking: "The model does not support that effort. Pick one of the efforts it offers.",
  model_context: "The model does not support that context window. Pick one of the windows it offers.",
  env_denied: "The policy on your computer does not let sessions run there. Change the allowed Envs on your computer.",
  env_unavailable: (message) => `That place to run is not ready on your computer: ${message}`,
  budget_policy: "A session limit needs a token or a USD limit. It is counted from estimates, not from your provider's bill.",
  budget_limit: "Use a limit of at least 1 token, or a USD amount above 0.",
  moguri_reference_env: "Ask Moguri reads the Moguri docs and code on your computer, so it has to run on Local. Choose Local under Runs on, or change the chat defaults on your computer.",
  moguri_reference_missing: "The Moguri on your computer has no bundled Moguri docs and code, so Ask Moguri cannot start. It comes with the Moguri desktop app.",
  attachment_image: "Moguri could not read that picture. Use a PNG, JPEG or WebP picture of at most 16 million pixels.",
  attachment_image_limit: "Pictures are limited to 8 MiB, also after Moguri converts them. Make it smaller and attach it again.",
  attachment_limit: "A message holds at most 16 attachments and 12 MiB. Remove one first.",
  attachment_denied: "Moguri no longer holds that attachment, for example after it restarted. Remove it and attach it again.",
  attachment_text: "Text of 50 lines or fewer goes into the message itself.",
  document_pending: "A document is still being read. Wait for it to finish or remove it, then send.",
  body_limit: "That is too large to send from a phone.",
  session_children_review: "Other sessions were attached to this one meanwhile. Nothing was changed. Check what is shown now and choose again.",
  session_children_stale: "The sessions attached to this one changed meanwhile. Nothing was changed. Check what is shown now and choose again.",
  cleanup_failed: (message) => message.replace("remove the session with skipCleanup", "delete the session on your computer, where you can skip the cleanup"),
  cleanup_unconfirmed: ON_COMPUTER,
  winddown_inspection: ON_COMPUTER,
  workspace_unconfirmed: ON_COMPUTER,
  not_archived: "This session is not archived any more. Nothing was changed.",
  not_interrupted: "This chat has no interrupted work to continue any more.",
};

const FALLBACK = "The action failed. Nothing was resent.";

/** What to show for a failed action. Error objects carry the gateway's `code`; anything else gets a fixed sentence. */
export function refusalText(failure: unknown): string {
  if (!(failure instanceof Error)) return FALLBACK;
  const code = "code" in failure && typeof failure.code === "string" ? failure.code : "", worded = REFUSALS[code];
  return (typeof worded === "function" ? worded(failure.message) : worded) ?? (failure.message || FALLBACK);
}
