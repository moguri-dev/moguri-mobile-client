import { fileURLToPath } from "node:url";
import { startFakeGateway } from "./fake-gateway/server.ts";

const port = Number(process.env.PORT ?? 8787);
const staticDir = process.argv.includes("--serve-dist") ? fileURLToPath(new URL("../dist", import.meta.url)) : undefined;
const pairingCode = process.env.MOGURI_FAKE_PAIRING_CODE ?? "TEST-CODE";
const gateway = await startFakeGateway({ port, pairingCode, ...(staticDir ? { staticDir } : {}) });
console.log(`Fake phone gateway (generated fixtures only) on ${gateway.origin}. Pairing code: ${pairingCode}`);
// A sleeping computer, for trying the offline screens by hand: `kill -USR2 <pid>` stops answering, and again wakes it.
let wake: (() => void) | null = null;
process.on("SIGUSR2", () => {
  if (wake) { wake(); wake = null; } else wake = gateway.sleep();
  console.log(wake ? "Asleep: requests hang until the next SIGUSR2." : "Awake again.");
});
console.log(`Send SIGUSR2 to process ${process.pid} to put it to sleep or wake it.`);
const stop = () => { void gateway.close().then(() => process.exit(0)); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
