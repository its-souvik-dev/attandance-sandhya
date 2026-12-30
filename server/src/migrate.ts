/** Run on purpose, as its own step. The API never migrates on start. */
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { connect } from "./database/client.js";

export async function migrateDatabase(url: string) {
  const { db, pool } = connect(url, 1);
  try {
    await migrate(db, { migrationsFolder: fileURLToPath(new URL("./database/migrations", import.meta.url)) });
  } finally {
    await pool.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  await migrateDatabase(process.env.DATABASE_URL);
  console.log("Migrations applied.");
}
