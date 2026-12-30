/** Proves the configured bucket works the way photos use it. Writes one small test object under staging/ and removes it. */
import { randomUUID } from "node:crypto";
import { loadConfig } from "./config/env.js";
import { createStorage } from "./shared/storage.js";

const config = loadConfig();
if (config.S3_ENDPOINT.includes("ACCOUNT_ID")) throw new Error("Replace ACCOUNT_ID in S3_ENDPOINT with your Cloudflare account ID.");
if (new URL(config.S3_ENDPOINT).pathname !== "/") throw new Error("S3_ENDPOINT must not include the bucket name. Remove everything after the host.");

const storage = createStorage(config);
const key = `staging/connection-check/${randomUUID()}`;
const type = "image/jpeg";
const bytes = Buffer.from("attendance storage check");
const signal = () => AbortSignal.timeout(10_000);
let failed = 0;

// Error names only: messages and URLs can contain signed links.
async function check(label: string, run: () => Promise<true | string>) {
  const result = await run().catch((error: unknown) => (error instanceof Error ? error.name : "failed"));
  if (result !== true) failed++;
  console.log(result === true ? `ok    ${label}` : `FAIL  ${label}: ${result}`);
  return result === true;
}

console.log(`Bucket ${config.S3_BUCKET}, frontend ${config.FRONTEND_ORIGIN}`);
const uploaded = await check("upload with a signed link", async () => {
  const response = await fetch(await storage.uploadUrl(key, type, bytes.length), { method: "PUT", body: bytes, headers: { "content-type": type }, signal: signal() });
  return response.ok || `HTTP ${response.status}`;
});
if (uploaded) {
  await check("server reads the object (GetObject)", async () => {
    const read = await storage.read(key, 1024);
    return (Buffer.isBuffer(read) && read.equals(bytes)) || "the bytes differ or are missing";
  });
  await check("view with a signed link", async () => {
    const response = await fetch(await storage.viewUrl(key), { signal: signal() });
    return (response.ok && Buffer.from(await response.arrayBuffer()).equals(bytes)) || `HTTP ${response.status}`;
  });
  await check("a stored photo cannot be replaced", async () => {
    await storage.writeOnce(key, Buffer.from("replacement"), type);
    const read = await storage.read(key, 1024);
    return (Buffer.isBuffer(read) && read.equals(bytes)) || "the object was overwritten";
  });
  await check("unsigned requests are refused", async () => {
    const response = await fetch(`${new URL(config.S3_ENDPOINT).origin}/${config.S3_BUCKET}/${key}`, { signal: signal() });
    return !response.ok || "the object is public";
  });
}
await check("browser uploads are allowed (CORS)", async () => {
  const response = await fetch(await storage.uploadUrl(key, type, bytes.length), {
    method: "OPTIONS", signal: signal(),
    headers: { origin: config.FRONTEND_ORIGIN, "access-control-request-method": "PUT", "access-control-request-headers": "content-type" },
  });
  const allowed = response.headers.get("access-control-allow-origin");
  return (response.ok && (allowed === config.FRONTEND_ORIGIN || allowed === "*")) || `add ${config.FRONTEND_ORIGIN} to the bucket's CORS policy`;
});
if (uploaded) {
  await check("test object removed", async () => {
    await storage.remove(key);
    return (await storage.read(key, 1024)) === null || "it is still there";
  });
}
storage.close();
console.log(failed ? `${failed} failed.` : "Storage is ready.");
process.exitCode = failed ? 1 : 0;
