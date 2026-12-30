/** Creates the local photo bucket and lets the frontend upload to it. The production bucket is set up by hand. */
import { loadConfig } from "./config/env.js";
import { createStorage } from "./shared/storage.js";

const config = loadConfig();
if (config.NODE_ENV === "production") throw new Error("Set up the production bucket in Cloudflare, with a bucket lock.");
const storage = createStorage(config);
await storage.setUp(config.FRONTEND_ORIGIN);
storage.close();
console.log(`Bucket ${config.S3_BUCKET} is ready.`);
