/** Deletes photos past their retention date. The attendance record and the photo's hash stay. Run daily. */
import { and, asc, eq, isNull, lt } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config/env.js";
import { connect, type Database } from "./database/client.js";
import { attendanceMedia } from "./database/schema.js";
import { createStorage, type Storage } from "./shared/storage.js";

export async function purgePhotos(db: Database, storage: Storage, now: Date) {
  let purged = 0;
  for (;;) {
    const due = await db.select({ id: attendanceMedia.id, objectKey: attendanceMedia.objectKey }).from(attendanceMedia)
      .where(and(lt(attendanceMedia.retainUntil, now), isNull(attendanceMedia.purgedAt))).orderBy(asc(attendanceMedia.retainUntil)).limit(200);
    if (due.length === 0) return purged;
    for (const photo of due) {
      await storage.remove(photo.objectKey);
      await db.update(attendanceMedia).set({ purgedAt: now }).where(eq(attendanceMedia.id, photo.id));
      purged++;
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = loadConfig();
  const { db, pool } = connect(config.DATABASE_URL, 1);
  const storage = createStorage(config);
  try {
    console.log(`${await purgePhotos(db, storage, new Date())} photos deleted.`);
  } finally {
    storage.close();
    await pool.end();
  }
}
