import { PhoneClient } from "../src/gateway/client.ts";
import { pairDevice } from "../src/gateway/pairing.ts";
import { startFakeGateway, type FakeGateway } from "../scripts/fake-gateway/server.ts";

export const waitFor = async (check: () => boolean, label: string, timeout = 5000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

/** A fake gateway with one paired, connected phone. Generated data only. */
export async function connectedPhone(): Promise<{ gateway: FakeGateway; client: PhoneClient; close: () => Promise<void> }> {
  const gateway = await startFakeGateway({ pairingCode: "ABCD-1234" });
  const client = new PhoneClient(gateway.origin, await pairDevice(gateway.origin, "ABCD-1234", "Test phone"));
  await client.connect();
  await waitFor(() => client.getState().status === "connected", "connection");
  return { gateway, client, close: async () => { client.disconnect(); await gateway.close(); } };
}
