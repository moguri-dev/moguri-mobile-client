import type { CommandResult, DraftEditor } from "@moguri-dev/sdk";
import type { PhoneClient } from "./client.ts";

/**
 * Sends the draft and trusts the service's reply. `DraftEditor.send` also needs a snapshot that shows the consumed draft, so on a
 * slow link it reports an error for a prompt that was queued.
 */
export function sendPrompt(client: PhoneClient, editor: DraftEditor, delivery: "auto" | "steer" | "queue"): Promise<CommandResult> {
  // Slash commands can leave other text in the draft, so only their snapshot says what it holds now.
  if (editor.getState().text.startsWith("/")) return editor.send(delivery);
  return editor.submit(async (expectedRevision) => {
    const result = await client.commandReply({ type: "message.send", sessionId: editor.sessionId, expectedRevision, delivery });
    // An accepted prompt empties the draft in the same commit, as its next revision.
    editor.receive({ revision: expectedRevision + 1, text: "", attachments: [] });
    return result;
  });
}
