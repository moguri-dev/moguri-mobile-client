// @vitest-environment node
import { PROTOCOL_VERSION } from "@moguri-dev/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PhoneClient } from "../src/gateway/client.ts";
import type { DeviceCredential } from "../src/gateway/credential.ts";
import { pairDevice } from "../src/gateway/pairing.ts";
import { startFakeGateway, type FakeGateway } from "../scripts/fake-gateway/server.ts";

const waitFor = async (check: () => boolean, label: string, timeout = 8000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

describe("a phone that cannot reach its computer", () => {
  let gateway: FakeGateway, credential: DeviceCredential, client: PhoneClient;
  beforeEach(async () => {
    gateway = await startFakeGateway({ pairingCode: "ABCD-1234" });
    credential = await pairDevice(gateway.origin, "ABCD-1234", "Test phone");
    client = new PhoneClient(gateway.origin, credential);
    // No test waits out a real 45 second read: every deadline passes after a moment instead.
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => timeout(Math.min(ms, 150)));
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(async () => { client.disconnect(); vi.restoreAllMocks(); await gateway.close(); });
  const offline = () => client.getState().status === "disconnected" && client.getState().error !== null && !client.getLink().attempting;

  it("keeps trying after the first read times out, and connects once the computer wakes", async () => {
    const wake = gateway.sleep();
    client.open();
    await waitFor(offline, "the timeout to show");
    expect(client.getState()).toMatchObject({ snapshot: null, error: "Your computer took too long to answer." });
    expect(client.getLink()).toMatchObject({ retrying: true, snapshotAt: null });
    wake();
    await waitFor(() => client.getState().status === "connected", "the connection");
    expect(client.getState()).toMatchObject({ error: null });
    expect(client.getLink()).toMatchObject({ attempting: false, computerProtocol: PROTOCOL_VERSION });
    expect(client.getLink().snapshotAt).toBeTypeOf("number");
  });

  it("waits longer between attempts, and tries at once when asked", async () => {
    const wake = gateway.sleep(), starts: number[] = [];
    let attempting = false;
    client.subscribeLink(() => { const now = client.getLink().attempting; if (now && !attempting) starts.push(Date.now()); attempting = now; });
    client.open();
    await waitFor(() => starts.length >= 3, "three attempts");
    expect(starts[2]! - starts[1]!).toBeGreaterThan(starts[1]! - starts[0]! + 500);
    await waitFor(offline, "the pause between attempts");
    client.open();
    expect(client.getLink().attempting).toBe(true);
    wake();
    await waitFor(() => client.getState().status === "connected", "the connection", 2000);
  });

  it("says when the next attempt starts, after a failed first read and after a lost connection", async () => {
    const wake = gateway.sleep();
    client.open();
    expect(client.getLink().retryAt).toBeNull();
    await waitFor(() => client.getLink().retryAt !== null, "the first pause");
    expect(client.getLink().retryAt! - Date.now()).toBeLessThanOrEqual(1000);
    wake();
    await waitFor(() => client.getState().status === "connected", "the connection");
    expect(client.getLink().retryAt).toBeNull();
    const wakeAgain = gateway.sleep();
    await waitFor(() => client.getLink().retryAt !== null, "the pause after losing the computer");
    expect(client.getLink()).toMatchObject({ attempting: false, retrying: true });
    expect(client.getState().snapshot).not.toBeNull();
    wakeAgain();
    await waitFor(() => client.getState().status === "connected", "the second connection");
    expect(client.getLink().retryAt).toBeNull();
  });

  it("keeps trying while the gateway refuses this login, and connects once it is allowed", async () => {
    gateway.denyIdentity(true);
    client.open();
    await waitFor(offline, "the refusal to show");
    expect(client.getState().error).toContain("Tailscale user");
    expect(client.getLink().retrying).toBe(true);
    gateway.denyIdentity(false);
    await waitFor(() => client.getState().status === "connected", "the connection");
  });

  it("stops trying when only an update can help, and knows the computer's protocol", async () => {
    gateway.speakProtocol(PROTOCOL_VERSION + 1);
    client.open();
    await waitFor(offline, "the refusal to show");
    expect(client.getLink()).toMatchObject({ retrying: false, computerProtocol: PROTOCOL_VERSION + 1 });
    const reads = gateway.snapshotReads();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(gateway.snapshotReads()).toBe(reads);
    gateway.speakProtocol(PROTOCOL_VERSION);
    client.open();
    await waitFor(() => client.getState().status === "connected", "the connection");
    expect(client.getLink()).toMatchObject({ retrying: true, computerProtocol: PROTOCOL_VERSION });
  });

  it("keeps the last snapshot when the computer falls asleep, and catches up when it wakes", async () => {
    client.open();
    await waitFor(() => client.getState().status === "connected", "the connection");
    const seen = client.getLink().snapshotAt;
    const wake = gateway.sleep();
    await waitFor(() => client.getState().status !== "connected", "the lost stream");
    expect(client.getState().snapshot?.sessions).toHaveLength(4);
    expect(client.getLink().snapshotAt).toBe(seen);
    wake();
    gateway.streamEvents(1);
    await waitFor(() => client.getState().status === "connected" && client.getState().snapshot?.seq === gateway.snapshot().seq, "the fresh snapshot");
  });

  it("says the phone was unpaired when that happens between the first read and the event stream", async () => {
    const refused: string[] = [];
    client.onRevoked((_message, code) => refused.push(code));
    let revoked = false;
    client.subscribe(() => { if (!revoked && client.getState().snapshot) { revoked = true; gateway.revoke(credential.deviceId); } });
    client.open();
    await waitFor(() => refused.length > 0, "the refusal");
    expect(refused).toEqual(["device_revoked"]);
    expect(client.getLink()).toMatchObject({ attempting: false, retrying: false });
  });

  it("says the phone was unpaired when that happens while the computer sleeps", async () => {
    const refused: string[] = [];
    client.onRevoked((_message, code) => refused.push(code));
    client.open();
    await waitFor(() => client.getState().status === "connected", "the connection");
    const wake = gateway.sleep();
    await waitFor(offline, "the drop to show");
    await new Promise((resolve) => setTimeout(resolve, 400));
    gateway.revoke(credential.deviceId);
    wake();
    await waitFor(() => refused.length > 0, "the refusal");
    expect(refused).toEqual(["device_revoked"]);
  });

  it("stops trying once disconnected", async () => {
    const wake = gateway.sleep();
    client.open();
    await waitFor(offline, "the timeout to show");
    client.disconnect();
    wake();
    // The reads that hung while asleep are answered now; nothing new may follow them.
    await new Promise((resolve) => setTimeout(resolve, 200));
    const reads = gateway.snapshotReads();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(gateway.snapshotReads()).toBe(reads);
    expect(gateway.liveSockets()).toBe(0);
    expect(client.getLink()).toMatchObject({ attempting: false, retrying: false });
  });
});
