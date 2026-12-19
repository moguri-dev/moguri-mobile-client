import { describe, expect, it } from "vitest";
import { assertPhoneCommand, assertPhoneQuery, PhoneScopeError } from "../src/gateway/scope.ts";

describe("phone command scope", () => {
  it("edits the text of a queued prompt but not its attachments", () => {
    const edit = { type: "queue.edit", sessionId: "s", messageId: "m", expectedRevision: 1, text: "New text" };
    expect(() => assertPhoneCommand(edit)).not.toThrow();
    expect(() => assertPhoneCommand({ ...edit, attachments: [] })).toThrow(/attachments/);
  });
  it.each([
    { type: "settings.save" }, { type: "policy.set", allowedEnvs: ["Local"] }, { type: "session.yolo", sessionId: "s", expectedRevision: 1 },
    { type: "provider.login" }, { type: "session.delete", sessionId: "s" }, { type: "terminal.input", sessionId: "s" },
  ])("refuses $type", (command) => {
    expect(() => assertPhoneCommand(command)).toThrow(PhoneScopeError);
  });
  it.each([{ projectId: "project-sample" }, { projectId: null }])("starts a session with the computer's defaults for %o", (target) => {
    expect(() => assertPhoneCommand({ type: "session.create", ...target })).not.toThrow();
  });
  it.each([
    {}, { projectId: "" }, { projectId: null, title: "Custom" }, { projectId: null, overrides: { autonomy: "Autopilot Max" } }, { projectId: "project-sample", workspaceMode: "checkout" },
    { projectId: "project-sample", workspaceId: "w" }, { projectFolderId: "f", folderProjects: [] }, { projectId: null, reference: "moguri" },
  ])("refuses a new session with %o", (options) => {
    expect(() => assertPhoneCommand({ type: "session.create", ...options })).toThrow(PhoneScopeError);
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
    for (const query of [{ type: "settings.file.export" }, { type: "activity.list", sessionId: "s" }, { type: "github.repositories" }, { type: "github.browse", scope, input: { resource: "settings" } }]) {
      expect(() => assertPhoneQuery(query)).toThrow(PhoneScopeError);
    }
  });
});
