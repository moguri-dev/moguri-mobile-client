// @vitest-environment node
import { PROTOCOL_VERSION } from "@moguri-dev/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { normalizePairingCode, pairDevice, pairingCodeFromHash, PairingError } from "../src/gateway/pairing.ts";
import { startFakeGateway, type FakeGateway } from "../scripts/fake-gateway/server.ts";

describe("pairing codes", () => {
  it("normalizes typed and scanned codes", () => {
    expect(normalizePairingCode(" abcd 1234 ")).toBe("ABCD-1234");
    expect(normalizePairingCode("ABCD-1234")).toBe("ABCD-1234");
    expect(normalizePairingCode("ABC")).toBeNull();
    expect(normalizePairingCode("ABCD-12345")).toBeNull();
  });
  it("reads the code from the QR fragment only", () => {
    expect(pairingCodeFromHash("#pair=abcd-1234")).toBe("ABCD-1234");
    expect(pairingCodeFromHash("#x=1&pair=WXYZ9876")).toBe("WXYZ-9876");
    expect(pairingCodeFromHash("#other=1")).toBeNull();
  });
});

describe("pairDevice", () => {
  let gateway: FakeGateway;
  beforeEach(async () => { gateway = await startFakeGateway({ pairingCode: "ABCD-1234" }); });
  afterEach(async () => { await gateway.close(); });

  it("pairs once and binds the device to one profile", async () => {
    const credential = await pairDevice(gateway.origin, "abcd1234", "Test phone");
    expect(credential).toMatchObject({ deviceName: "Test phone", profileId: "fixture-profile" });
    expect(credential.token.length).toBeGreaterThanOrEqual(32);
    await expect(pairDevice(gateway.origin, "ABCD-1234", "Second")).rejects.toMatchObject({ code: "pairing_expired" });
  });
  it("refuses an expired code", async () => {
    gateway.newPairingCode("WXYZ-9876", -1);
    await expect(pairDevice(gateway.origin, "WXYZ-9876", "Phone")).rejects.toMatchObject({ code: "pairing_expired", status: 403 });
  });
  it("refuses a wrong code and an unreachable gateway", async () => {
    await expect(pairDevice(gateway.origin, "ZZZZ-0000", "Phone")).rejects.toMatchObject({ code: "pairing_code" });
    await expect(pairDevice("http://127.0.0.1:9", "ABCD-1234", "Phone")).rejects.toMatchObject({ code: "gateway_unreachable" });
  });
  it("refuses a gateway that speaks another protocol without saving anything", async () => {
    const fetcher = (async () => new Response(JSON.stringify({ deviceId: "d", token: "t".repeat(43), profileId: "p", protocolVersion: PROTOCOL_VERSION + 1 }))) as typeof fetch;
    await expect(pairDevice("http://gateway.invalid", "ABCD-1234", "Phone", fetcher)).rejects.toBeInstanceOf(PairingError);
    await expect(pairDevice("http://gateway.invalid", "ABCD-1234", "Phone", fetcher)).rejects.toMatchObject({ code: "protocol_mismatch" });
  });
});
