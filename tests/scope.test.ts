import { describe, expect, it } from "vitest";
import { PHONE_COMMAND_TYPES as GATEWAY_COMMAND_TYPES } from "@moguri-dev/sdk";
import { assertPhoneCommand, PHONE_COMMAND_TYPES, PhoneScopeError } from "../src/gateway/scope.ts";

describe("phone command scope", () => {
  it("allows exactly the starting, steering, answering and stopping commands", () => {
    expect([...PHONE_COMMAND_TYPES].sort()).toEqual(["approval.respond", "attention.acknowledge", "draft.save", "message.send",
      "question.answer", "question.answer_batch", "queue.edit", "queue.remove", "queue.reorder", "queue.send-now", "session.create", "session.stop", "terminal.close", "terminal.open"]);
  });
  it("sends only commands the pinned gateway allows, and leaves queue.add unused", () => {
    const gateway: readonly string[] = GATEWAY_COMMAND_TYPES;
    expect(PHONE_COMMAND_TYPES.filter((type) => !gateway.includes(type))).toEqual([]);
    expect(gateway.filter((type) => !(PHONE_COMMAND_TYPES as readonly string[]).includes(type))).toEqual(["queue.add"]);
  });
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
});
