import { ClientError } from "@moguri-dev/sdk";
import { describe, expect, it } from "vitest";
import { refusalText } from "../src/gateway/refusals.ts";
import { PhoneScopeError } from "../src/gateway/scope.ts";

describe("what the phone says when the computer refuses", () => {
  it.each([
    ["revision_conflict", /changed .* first\. Nothing was applied/], ["turn_active", /Stop it or wait/], ["model_unavailable", /no longer available.*Nothing was selected in its place/],
    ["model_env", /not offered where this session runs/], ["model_thinking", /does not support that effort/], ["model_context", /does not support that context window/],
    ["env_denied", /policy on your computer/], ["budget_policy", /token or a USD limit/], ["budget_limit", /at least 1 token/],
    ["moguri_reference_env", /has to run on Local/], ["moguri_reference_missing", /no bundled Moguri docs/],
    ["attachment_image", /PNG, JPEG or WebP/], ["attachment_image_limit", /8 MiB/], ["attachment_limit", /16 attachments and 12 MiB/], ["attachment_denied", /attach it again/],
    ["attachment_text", /50 lines or fewer/], ["document_pending", /still being read/], ["body_limit", /too large to send/],
  ])("words %s for a phone", (code, expected) => {
    expect(refusalText(new ClientError(code, "The service's own words."))).toMatch(expected);
  });
  it("keeps the service's words where they already say which limit or rule applies", () => {
    expect(refusalText(new ClientError("file_limit", "This kind of file is limited to 128 KiB."))).toBe("This kind of file is limited to 128 KiB.");
    expect(refusalText(new ClientError("env_unavailable", "No remote host is set up."))).toBe("That place to run is not ready on your computer: No remote host is set up.");
    expect(refusalText(new PhoneScopeError("A paired phone can change a session's model."))).toBe("A paired phone can change a session's model.");
    expect(refusalText(new ClientError("something_new", "A new refusal."))).toBe("A new refusal.");
  });
  it("never shows an empty or foreign value", () => {
    expect(refusalText("boom")).toBe("The action failed. Nothing was resent.");
    expect(refusalText(new Error(""))).toBe("The action failed. Nothing was resent.");
  });
});
