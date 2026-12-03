import { fileURLToPath } from "node:url";
import { startFakeGateway } from "./fake-gateway/server.ts";

const port = Number(process.env.PORT ?? 8787);
const staticDir = process.argv.includes("--serve-dist") ? fileURLToPath(new URL("../dist", import.meta.url)) : undefined;
const pairingCode = process.env.MOGURI_FAKE_PAIRING_CODE ?? "TEST-CODE";
const gateway = await startFakeGateway({ port, pairingCode, ...(staticDir ? { staticDir } : {}) });
console.log(`Fake phone gateway (generated fixtures only) on ${gateway.origin}. Pairing code: ${pairingCode}`);
const stop = () => { void gateway.close().then(() => process.exit(0)); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
