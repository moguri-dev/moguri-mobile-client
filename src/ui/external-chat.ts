import type { ExternalChatTurn, PublicMessage, ToolCall } from "@moguri-dev/sdk";
import type { ChatTurn } from "./chat-scroll.ts";

const withImages = (text: string, images: number): string => [text, ...(images ? [`(${images} ${images === 1 ? "image" : "images"}, shown on your computer)`] : [])].filter(Boolean).join("\n\n");

/** Claude Code's transcript as the messages of a normal chat. Thoughts are left out, as in every chat on the phone. */
export function externalMessages(turns: readonly ExternalChatTurn[]): PublicMessage[] {
  return turns.flatMap((turn) => {
    const at = turn.startedAt ?? "", message = (id: string, role: PublicMessage["role"], text: string, timestamp: string | null): PublicMessage => ({ id, turnId: turn.id, role, text, timestamp: timestamp ?? at });
    return [
      ...(turn.prompt ? [message(turn.id, turn.prompt.automatic ? "notice" : "user", withImages(turn.prompt.text, turn.prompt.images), turn.prompt.at)] : []),
      ...turn.parts.flatMap((part): PublicMessage[] => {
        if (part.kind === "user") return [message(part.id, "user", withImages(part.text, part.images), part.at)];
        if (part.kind !== "tool") return part.kind === "thought" ? [] : [message(part.id, "assistant", part.text, part.at)];
        const call: ToolCall = { id: part.id, name: part.name, arguments: { description: part.subject ?? part.label } };
        return [{ ...message(part.id, "tool", part.result ?? "", part.startedAt), toolCalls: [call], outcome: part.status }];
      }),
    ];
  });
}
/** The prompts a reader can jump to. What Claude Code started by itself is not one. */
export function externalTurns(profileId: string, sessionId: string, turns: readonly ExternalChatTurn[], messages: readonly PublicMessage[]): ChatTurn[] {
  const index = new Map(messages.map((message, position) => [message.id, position]));
  return turns.flatMap((turn): ChatTurn[] => {
    const messageIndex = index.get(turn.id), text = messageIndex === undefined ? "" : messages[messageIndex]!.text.trim();
    return !turn.prompt || turn.prompt.automatic || messageIndex === undefined || !text ? [] :
      [{ kind: "prompt", id: `prompt-${turn.id}`, profileId, sessionId, turnId: turn.id, messageId: turn.id, messageIndex, timestamp: turn.prompt.at ?? "", text }];
  });
}
