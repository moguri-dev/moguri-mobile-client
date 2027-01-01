import { claudeAgentModels, ClientError, type ClaudeInstallation, type ModelInfo, type ModelProvider, type Snapshot } from "@moguri-dev/sdk";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fixtureSnapshot } from "../scripts/fake-gateway/fixtures.ts";
import type { PhoneClient } from "../src/gateway/client.ts";
import { refusalText } from "../src/gateway/refusals.ts";
import { assertPhoneCommand, PhoneScopeError } from "../src/gateway/scope.ts";
import { claudeCodeNote } from "../src/ui/claude-code.ts";
import { startupControls } from "../src/ui/controls.ts";
import { FavoriteModelsProvider } from "../src/ui/favorites.tsx";
import { ModelPicker } from "../src/ui/ModelPicker.tsx";
import { OptionsSheet } from "../src/ui/SessionOptions.tsx";

const OLD = "claude-agent.claude-opus-9-1";
const installation = (change: Partial<ClaudeInstallation> = {}): ClaudeInstallation => ({ version: "9.0.1", latest: "9.0.2", channel: "latest", outdated: true, models: "reported", modelsDiagnostic: null,
  signIn: { signedOut: false, available: true, reason: null, running: false, last: null },
  update: { method: "claude-update", command: "claude update", available: true, reason: null, running: false, last: null }, ...change });
/** The fixture profile with the models a generated Claude Code reports: Opus 9.2 and Sonnet 9 now, and two older Opus versions. */
function claudeSnapshot(favoriteModels: string[] = []): Snapshot {
  const snapshot = fixtureSnapshot(), row = (value: string, resolvedModel: string) => ({ value, resolvedModel, displayName: value, description: "" });
  const reported = [row("opus", "claude-opus-9-2"), row("sonnet", "claude-sonnet-9"), row("claude-opus-9-1", "claude-opus-9-1"), row("claude-opus-8", "claude-opus-8")];
  snapshot.provider.models.push(...claudeAgentModels(reported).filter((entry) => entry.offered).map((entry) => entry.model));
  snapshot.provider.catalogue!.providers.push({ id: "claude-agent", name: "Claude Agent", source: "claude-agent", scope: "agent", status: "connected", diagnostic: null, enabled: true, endpointId: null, installation: installation() } as ModelProvider);
  Object.assign(snapshot.settings.values, { favoriteModels });
  return snapshot;
}
async function open(snapshot: Snapshot, selected: string | null = null) {
  const { models } = snapshot.provider, onPick = vi.fn();
  render(<FavoriteModelsProvider client={{} as PhoneClient} snapshot={snapshot}>
    <ModelPicker snapshot={snapshot} models={models} selected={models.find((model) => model.id === selected) ?? null} none="Not selected" disabled={false} onPick={onPick} />
  </FavoriteModelsProvider>);
  await userEvent.click(screen.getByRole("button", { name: /^Model / }));
  return { sheet: within(screen.getByRole("dialog", { name: "Choose a model" })), onPick };
}
const names = (list: HTMLElement) => within(list).getAllByRole("button", { name: /^(?!Star )/ }).map((button) => button.textContent);

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) { this.open = false; };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("the Claude models in the picker", () => {
  it("lists the latest of each family by its exact name and opens the older versions under More models", async () => {
    const { sheet, onPick } = await open(claudeSnapshot());
    expect(names(sheet.getByRole("list", { name: "Claude Agent" }))).toEqual(["Claude Agent / Sonnet 9", "Claude Agent / Opus 9.2"]);
    const more = sheet.getByRole("button", { name: "More models (2) from Claude Agent" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(sheet.queryByText("Claude Agent / Opus 9.1")).toBeNull();
    await userEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    const older = sheet.getByRole("list", { name: "Older models from Claude Agent" });
    expect(names(older)).toEqual(["Claude Agent / Opus 9.1", "Claude Agent / Opus 8"]);
    await userEvent.click(within(older).getByRole("button", { name: "Claude Agent / Opus 9.1" }));
    expect(onPick).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: OLD }));
  });
  it("keeps an older version in use listed and marked", async () => {
    const { sheet } = await open(claudeSnapshot(), OLD);
    expect(names(sheet.getByRole("list", { name: "Claude Agent" }))).toEqual(["Claude Agent / Sonnet 9", "Claude Agent / Opus 9.2", "Claude Agent / Opus 9.1"]);
    expect(sheet.getByRole("button", { name: "Claude Agent / Opus 9.1" }).getAttribute("aria-current")).toBe("true");
    expect(sheet.getByRole("button", { name: "More models (1) from Claude Agent" })).toBeTruthy();
  });
  it("finds older versions while searching and lists a starred one at the top", async () => {
    const { sheet } = await open(claudeSnapshot(["claude-agent.claude-opus-8"]));
    expect(names(sheet.getByRole("list", { name: "Starred" }))).toEqual(["Claude Agent / Opus 8"]);
    await userEvent.type(sheet.getByRole("searchbox", { name: "Search models" }), "opus 9.1");
    expect(names(sheet.getByRole("list", { name: "Claude Agent" }))).toEqual(["Claude Agent / Opus 9.1"]);
    expect(sheet.queryByRole("button", { name: /^More models/ })).toBeNull();
  });
  it("shows the installed version and that it is outdated, without offering an update", async () => {
    const { sheet } = await open(claudeSnapshot());
    expect(sheet.getByText("Claude Code 9.0.1 on your computer is outdated; 9.0.2 is available. Update it there to get the newest models.")).toBeTruthy();
    expect(sheet.queryByRole("button", { name: /update/i })).toBeNull();
  });
});

describe("the installed Claude Code", () => {
  it("is described when current, while it is updated and when its list could not be read", () => {
    expect(claudeCodeNote(installation({ outdated: false, latest: "9.0.1" }))).toBe("Claude Code 9.0.1 on your computer.");
    expect(claudeCodeNote(installation({ update: { ...installation().update, running: true } }))).toBe("Claude Code 9.0.1 is being updated on your computer.");
    expect(claudeCodeNote(installation({ outdated: false, latest: null, models: "aliases", modelsDiagnostic: "Generated list failure." }))).toBe("Claude Code 9.0.1 on your computer. Generated list failure.");
  });
  it("is never updated from a phone", () => {
    for (const command of [{ type: "harness.update", harness: "claude-agent" }, { type: "harness.update", harness: "claude-agent", confirmNoSessions: true },
      { type: "settings.update", scope: "shared", values: { claudeAgent: { autoUpdate: true } }, expectedRevision: 0 }]) expect(() => assertPhoneCommand(command)).toThrow(PhoneScopeError);
  });
});

describe("a pinned version", () => {
  it("that is gone stays selected, says so and shows the service's reason", () => {
    const snapshot = claudeSnapshot(), controls = { ...snapshot.sessions[0]!.controls, modelId: OLD }, onChange = vi.fn();
    snapshot.provider.models = snapshot.provider.models.filter((model) => model.id !== OLD);
    render(<OptionsSheet snapshot={snapshot} controls={controls} routing={null} kupoNote={null} busy={false} error={null} locked={null} onChange={onChange} onClose={() => {}} />);
    expect(screen.getByRole("button", { name: `Model ${OLD} (not available here)` })).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    const reason = "Claude Code no longer offers claude-opus-9-1 for your account. Nothing was started and no other model was used.";
    expect(refusalText(new ClientError("claude_agent_model", reason))).toBe(reason);
  });
  it("of one chat never becomes the model of new sessions when the saved default is gone", () => {
    const snapshot = claudeSnapshot(), [first, second] = snapshot.sessions as [Snapshot["sessions"][number], Snapshot["sessions"][number]];
    snapshot.settings.values.startup!.global = { modelId: "generated-gone" };
    const use = (session: typeof first, modelId: ModelInfo["id"], updatedAt: string) => Object.assign(session, { kind: "agent", updatedAt, controls: { ...session.controls, modelId } });
    snapshot.sessions = [use(first, OLD, "2026-01-03T00:00:00.000Z"), use(second, "claude-agent.opus", "2026-01-02T00:00:00.000Z")];
    expect(startupControls(snapshot, null).modelId).toBe("claude-agent.opus");
  });
});
