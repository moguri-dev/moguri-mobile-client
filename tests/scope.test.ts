import { describe, expect, it } from "vitest";
import { assertPhoneCommand, assertPhoneQuery, PhoneScopeError } from "../src/gateway/scope.ts";

describe("phone command scope", () => {
  it("edits a queued prompt's text and the attachments the service captured for it", () => {
    const edit = { type: "queue.edit", sessionId: "s", messageId: "m", expectedRevision: 1, text: "New text" };
    expect(() => assertPhoneCommand(edit)).not.toThrow();
    expect(() => assertPhoneCommand({ ...edit, attachments: [] })).not.toThrow();
  });
  it.each([
    { type: "settings.save" }, { type: "policy.set", allowedEnvs: ["Local"] }, { type: "session.yolo", sessionId: "s", expectedRevision: 1 },
    { type: "provider.login" }, { type: "session.delete", sessionId: "s" }, { type: "terminal.input", sessionId: "s" },
    { type: "session.autonomy", sessionId: "s", expectedRevision: 1, autonomy: "Autopilot" }, { type: "attachment.read", sessionId: "s", attachmentId: "a" },
  ])("refuses $type", (command) => {
    expect(() => assertPhoneCommand(command)).toThrow(PhoneScopeError);
  });
  it("archives, restores and continues a session with only what the computer's own dialogs send", () => {
    const children = { action: "archive", expected: [{ sessionId: "c", parentSessionId: "s" }] };
    expect(() => assertPhoneCommand({ type: "session.archive", sessionId: "s" })).not.toThrow();
    expect(() => assertPhoneCommand({ type: "session.archive", sessionId: "s", expectedRevision: 1, children, confirmRunning: true })).not.toThrow();
    expect(() => assertPhoneCommand({ type: "session.restore", sessionId: "s" })).not.toThrow();
    expect(() => assertPhoneCommand({ type: "session.continue", sessionId: "s" })).not.toThrow();
    expect(() => assertPhoneCommand({ type: "session.archive", sessionId: "s", skipCleanup: true })).toThrow(PhoneScopeError);
    expect(() => assertPhoneCommand({ type: "session.restore", sessionId: "s", expectedRevision: 1 })).toThrow(PhoneScopeError);
    for (const type of ["session.resume", "session.interruption.dismiss", "session.bulk", "project.remove"]) expect(() => assertPhoneCommand({ type, sessionId: "s" })).toThrow(PhoneScopeError);
  });
  it("deletes a session only with the confirmation, and never skips the project's cleanup script", () => {
    const remove = { type: "session.delete", sessionId: "s", expectedRevision: 1, confirm: true };
    expect(() => assertPhoneCommand(remove)).not.toThrow();
    expect(() => assertPhoneCommand({ ...remove, confirmRunning: true, children: { action: "delete", expected: [] } })).not.toThrow();
    expect(() => assertPhoneCommand({ ...remove, confirm: false })).toThrow(/only after you confirm/);
    expect(() => assertPhoneCommand({ type: "session.delete", sessionId: "s", expectedRevision: 1 })).toThrow(/only after you confirm/);
    expect(() => assertPhoneCommand({ ...remove, skipCleanup: true })).toThrow(PhoneScopeError);
  });
  it.each([{ projectId: "project-sample" }, { projectId: null }])("starts a session with the computer's defaults for %o", (target) => {
    expect(() => assertPhoneCommand({ type: "session.create", ...target })).not.toThrow();
  });
  it.each([
    {}, { projectId: "" }, { projectId: null, title: "Custom" }, { projectId: null, overrides: { autonomy: "Autopilot Max" } }, { projectId: "project-sample", workspaceMode: "checkout" },
    { projectId: "project-sample", workspaceId: "w" }, { projectFolderId: "f", folderProjects: [] }, { projectId: "project-sample", reference: "moguri" }, { projectId: null, reference: "other" },
    { projectId: null, overrides: { automaticApprovals: true } }, { projectId: null, overrides: { verbosity: "minimal" } }, { projectId: null, overrides: { modelOptions: { thinkingEffort: "high", other: 1 } } },
  ])("refuses a new session with %o", (options) => {
    expect(() => assertPhoneCommand({ type: "session.create", ...options })).toThrow(PhoneScopeError);
  });
  it("starts a session with a chosen model, effort, context window, Kupo mode, Env and budget, and Ask Moguri as a free chat", () => {
    const overrides = { env: "Local", modelId: "fixture-model", modelOptions: { thinkingEffort: "high", contextWindow: 100_000 }, preferredThinkingEffort: "high", kupoMode: "balanced", budget: { kind: "limited", tokens: 1000, basis: "estimate" } };
    expect(() => assertPhoneCommand({ type: "session.create", projectId: "project-sample", overrides })).not.toThrow();
    expect(() => assertPhoneCommand({ type: "session.create", projectId: null, reference: "moguri" })).not.toThrow();
    expect(() => assertPhoneCommand({ type: "session.create", projectId: null, reference: "moguri", overrides: { modelId: "fixture-model" } })).not.toThrow();
  });
  it("changes a session's options but never saves the choice for new chats", () => {
    const configure = { type: "session.configure", sessionId: "s", expectedRevision: 1, controls: { env: "Local", modelId: "fixture-model", autonomy: "Manual", budget: { kind: "unlimited" } } };
    expect(() => assertPhoneCommand(configure)).not.toThrow();
    expect(() => assertPhoneCommand({ ...configure, rememberModelSelection: true })).toThrow(/default for new chats/);
    expect(() => assertPhoneCommand({ ...configure, rememberModelSelection: false })).toThrow(PhoneScopeError);
  });
  it.each(["/yolo", "/autonomy Autopilot"])("refuses %s as a queued prompt", (text) => {
    expect(() => assertPhoneCommand({ type: "queue.edit", sessionId: "s", messageId: "m", expectedRevision: 1, text })).toThrow(/autonomy on your computer/);
    expect(() => assertPhoneCommand({ type: "queue.add", sessionId: "s", expectedRevision: 1, text })).toThrow(PhoneScopeError);
  });
  it.each(["/approve", "/kupo set fixture-model", "/kupo decision fixture-local", "/kupo decision auto"])("refuses %s, which the computer decides", (text) => {
    expect(() => assertPhoneCommand({ type: "queue.add", sessionId: "s", expectedRevision: 1, text })).toThrow(PhoneScopeError);
  });
  it("attaches content, never a path on the computer", () => {
    const target = { sessionId: "s", expectedRevision: 0, stage: "draft" };
    expect(() => assertPhoneCommand({ type: "attachment.upload.add", ...target, data: "QQ==", name: "notes.txt", captureId: "c" })).not.toThrow();
    expect(() => assertPhoneCommand({ type: "attachment.image.add", ...target, data: "QQ==", name: "photo.png" })).not.toThrow();
    expect(() => assertPhoneCommand({ type: "attachment.paste.add", ...target, text: "x" })).not.toThrow();
    expect(() => assertPhoneCommand({ type: "attachment.document.cancel", sessionId: "s", captureId: "c" })).not.toThrow();
    expect(() => assertPhoneCommand({ type: "attachment.upload.add", ...target, data: "QQ==", name: "notes.txt", path: "/generated/notes.txt" })).toThrow(/path on your computer/);
    for (const type of ["attachment.add", "attachment.file.add", "attachment.folder.add", "attachment.github.add", "attachment.session.add"]) {
      expect(() => assertPhoneCommand({ type, sessionId: "s", expectedRevision: 0, path: "/generated/notes.txt" })).toThrow(PhoneScopeError);
    }
  });
  it("opens a terminal only in the session's own folder", () => {
    const open = { type: "terminal.open", sessionId: "s", cols: 80, rows: 24 };
    expect(() => assertPhoneCommand(open)).not.toThrow();
    expect(() => assertPhoneCommand({ ...open, root: "/generated/elsewhere" })).toThrow(/folder/);
    expect(() => assertPhoneCommand({ ...open, scriptId: "script" })).toThrow(/script/);
  });
  it("allows a one-off approval but refuses saving a permission rule", () => {
    expect(() => assertPhoneCommand({ type: "approval.respond", sessionId: "s", approvalId: "a", allow: true })).not.toThrow();
    expect(() => assertPhoneCommand({ type: "approval.respond", sessionId: "s", approvalId: "a", allow: true, remember: { scope: "session" } }))
      .toThrow(/permission rule/);
  });
  it("reads a session's panes but no settings, other activity or whole-account GitHub data", () => {
    const scope = { env: "Local", projectId: "p", sessionId: "s" };
    expect(() => assertPhoneQuery({ type: "session.git", sessionId: "s", diff: true })).not.toThrow();
    expect(() => assertPhoneQuery({ type: "github.browse", scope, input: { resource: "files" } })).not.toThrow();
    for (const type of ["attachment.staged", "routing.options", "routing.modes"]) expect(() => assertPhoneQuery({ type, sessionId: "s" })).not.toThrow();
    for (const type of ["attachment.read", "attachment.document.read", "moguri.diagnostics", "moguri.report"]) expect(() => assertPhoneQuery({ type, sessionId: "s" })).toThrow(PhoneScopeError);
    for (const query of [{ type: "settings.file.export" }, { type: "activity.list", sessionId: "s" }, { type: "github.repositories" }, { type: "github.browse", scope, input: { resource: "settings" } }]) {
      expect(() => assertPhoneQuery(query)).toThrow(PhoneScopeError);
    }
  });
});
