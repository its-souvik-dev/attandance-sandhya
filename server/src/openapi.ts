/** Writes openapi.json, from which the frontend client types are generated. Needs no database. */
import { writeFile } from "node:fs/promises";
import { buildApp } from "./app.js";
import { loadConfig } from "./config/env.js";
import { connect } from "./database/client.js";
import { createStorage } from "./shared/storage.js";

const config = loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: "postgres://unused/unused", JWT_SECRET: "x".repeat(32), FRONTEND_ORIGIN: "http://localhost:3000", S3_ENDPOINT: "http://unused", S3_BUCKET: "unused", S3_ACCESS_KEY_ID: "unused", S3_SECRET_ACCESS_KEY: "unused" });
const { db, pool } = connect(config.DATABASE_URL, 1);
const app = await buildApp({ config, db, storage: createStorage(config) });
await app.ready();
await writeFile("openapi.json", `${JSON.stringify(app.swagger(), null, 2)}\n`);
await app.close();
await pool.end();
