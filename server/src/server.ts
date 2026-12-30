import { buildApp } from "./app.js";
import { loadConfig } from "./config/env.js";
import { connect } from "./database/client.js";
import { createStorage } from "./shared/storage.js";

const config = loadConfig();
const { db, pool } = connect(config.DATABASE_URL);
const storage = createStorage(config);
const app = await buildApp({ config, db, storage });
pool.on("error", (error) => app.log.error({ err: error }, "idle database connection failed"));

let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    app.log.info({ signal }, "shutting down");
    await app.close();
    storage.close();
    await pool.end();
    process.exit(0);
  });
}

await app.listen({ host: config.HOST, port: config.PORT });
