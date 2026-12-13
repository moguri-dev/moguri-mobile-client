import { describe, expect, it } from "vitest";
import { applicationServerKey, sessionFromHash, subscriptionKeys } from "../src/gateway/push.ts";

describe("push helpers", () => {
  it("decodes a base64url VAPID key", () => {
    expect([...applicationServerKey("BAcH_-8")]).toEqual([4, 7, 7, 255, 239]);
  });
  it("keeps only the endpoint and keys of a browser subscription", () => {
    const toJSON = () => ({ endpoint: "https://push.example.invalid/generated", expirationTime: null, keys: { p256dh: "generated-key", auth: "generated-auth" } });
    expect(subscriptionKeys({ toJSON })).toEqual({ endpoint: "https://push.example.invalid/generated", keys: { p256dh: "generated-key", auth: "generated-auth" } });
    expect(() => subscriptionKeys({ toJSON: () => ({ endpoint: "https://push.example.invalid/generated" }) })).toThrow(/incomplete/);
  });
  it("reads the session a tapped notification names", () => {
    expect(sessionFromHash("#session=session-done")).toBe("session-done");
    expect(sessionFromHash("#pair=ABCD-1234")).toBeNull();
  });
});
