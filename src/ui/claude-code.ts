import { CLAUDE_AGENT_PROVIDER_ID, type ClaudeInstallation, type Snapshot } from "@moguri-dev/sdk";

export const claudeInstallation = (snapshot: Pick<Snapshot, "provider">): ClaudeInstallation | null =>
  snapshot.provider.catalogue?.providers.find((provider) => provider.id === CLAUDE_AGENT_PROVIDER_ID)?.installation ?? null;

/** The Claude Code version on the computer and whether it is outdated. A phone never updates it, so this names no command and no button. */
export function claudeCodeNote({ version, latest, outdated, modelsDiagnostic, update }: ClaudeInstallation): string {
  const state = update.running ? " is being updated on your computer." : outdated ? ` on your computer is outdated${latest ? `; ${latest} is available` : ""}. Update it there to get the newest models.` : " on your computer.";
  return [`Claude Code ${version}${state}`, ...(modelsDiagnostic ? [modelsDiagnostic] : [])].join(" ");
}
