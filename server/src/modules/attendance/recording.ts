/** Recording an event: reserve a time for a photo, receive it, verify it, and only then write attendance. */
import { and, desc, eq, inArray, lt, ne } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import sharp from "sharp";
import { createHash } from "node:crypto";
import type { Transaction } from "../../database/client.js";
import { attendanceDays, attendanceEvents, attendanceMedia, attendanceReviews, attendanceUploadSessions as sessions, employeeProfiles } from "../../database/schema.js";
import { audit } from "../../shared/audit.js";
import { AppError, conflict, invalid, notFound, violatedConstraint } from "../../shared/errors.js";
import type { Actor } from "../../types.js";
import { closeOverdueDays, currentDays, eventsOf, presentSlot, summarize } from "./days.js";
import { nextEvent, PROGRESS_AFTER, type EventType, type Slot } from "./rules.js";

export const MAX_PHOTO_BYTES = 200_000;
const MAX_SIDE = 640;
const SESSION_MINUTES = 10;
const RETENTION_MONTHS = 12;

type Session = typeof sessions.$inferSelect;
const stagingKey = (s: Session) => `staging/${s.organizationId}/${s.id}`;
const finalKey = (s: Session) => `photos/${s.organizationId}/${s.id}.webp`;

/** Admins keep the records and are not scheduled themselves. */
const isScheduled = (actor: Actor) => actor.role.panel !== "admin" && actor.permissions.has("attendance.create");

export async function photosOf(app: FastifyInstance, dayId: string) {
  const rows = await app.db.select({ type: attendanceEvents.eventType, key: attendanceMedia.objectKey, purgedAt: attendanceMedia.purgedAt })
    .from(attendanceEvents).innerJoin(attendanceMedia, eq(attendanceMedia.id, attendanceEvents.mediaId)).where(eq(attendanceEvents.dayId, dayId));
  const links = await Promise.all(rows.filter((r) => !r.purgedAt).map(async (r) => [r.type, await app.storage.viewUrl(r.key)] as const));
  return Object.fromEntries(links) as Partial<Record<EventType, string>>;
}

export async function today(app: FastifyInstance, actor: Actor) {
  const now = app.now();
  await closeOverdueDays(app.db, actor.organizationId, now);
  const [profile] = await app.db.select({ photoNoticeAt: employeeProfiles.photoNoticeAt }).from(employeeProfiles).where(eq(employeeProfiles.id, actor.employeeId));
  const found = isScheduled(actor) ? (await currentDays(app.db, actor.organizationId, actor.timeZone, [actor.employeeId], now)).get(actor.employeeId) : null;
  const current = found?.current;
  const recorded = current?.day ? (await eventsOf(app.db, [current.day.id])).get(current.day.id)! : {};
  const open = current && current.slot.opensAt <= now && now < current.slot.closesAt && (!current.day || current.day.approval === "NOT_READY");
  return {
    serverNow: now.toISOString(), noticeAccepted: Boolean(profile?.photoNoticeAt), shift: current ? presentSlot(current.slot) : null, away: found?.away ?? null,
    next: open ? nextEvent(recorded, current.slot.halfDay) : null, recorded, photos: current?.day ? await photosOf(app, current.day.id) : {},
  };
}

/** Creates the day if needed and locks it, so two phones cannot record at the same moment. */
async function lockDay(tx: Transaction, actor: Actor, slot: Slot) {
  const { workDate, shiftName, shiftStartsAt, shiftEndsAt, opensAt, closesAt, plannedLunchMinutes, lateGraceMinutes, earlyGraceMinutes, halfDay } = slot;
  const plan = { shiftName, shiftStartsAt, shiftEndsAt, opensAt, closesAt, plannedLunchMinutes, lateGraceMinutes, earlyGraceMinutes, halfDay };
  await tx.insert(attendanceDays).values({
    organizationId: actor.organizationId, employeeId: actor.employeeId, workDate, ...plan,
  }).onConflictDoUpdate({ target: [attendanceDays.employeeId, attendanceDays.workDate], set: plan, setWhere: eq(attendanceDays.progress, "NOT_STARTED") });
  const [day] = await tx.select().from(attendanceDays).where(and(eq(attendanceDays.employeeId, actor.employeeId), eq(attendanceDays.workDate, workDate))).for("update");
  return day!;
}

const outOfSequence = (next: EventType | null) => conflict("EVENT_OUT_OF_SEQUENCE", "This step is already recorded or not next. Your day has been refreshed.", { next });

export type PhotoClaim = { event: EventType; sha256: string; bytes: number; contentType: "image/webp" | "image/jpeg" };

/** Fixes the attendance time. Repeating the same key returns the same time with a fresh upload link. */
export async function openUpload(app: FastifyInstance, actor: Actor, idempotencyKey: string, claim: PhotoClaim) {
  const now = app.now();
  const find = async () => (await app.db.select().from(sessions).where(and(eq(sessions.employeeId, actor.employeeId), eq(sessions.idempotencyKey, idempotencyKey))))[0];
  let session = await find();
  if (!session) {
    await closeOverdueDays(app.db, actor.organizationId, now);
    const found = isScheduled(actor) ? (await currentDays(app.db, actor.organizationId, actor.timeZone, [actor.employeeId], now)).get(actor.employeeId) : null;
    const current = found?.current;
    if (found?.away && !current) throw conflict("AWAY", found.away.kind === "HOLIDAY" ? `Today is a holiday: ${found.away.name}.` : "You are on approved leave today.");
    if (!current) throw conflict("NO_SHIFT", "You have no shift today. Ask your admin if you should be working.");
    if (now < current.slot.opensAt || now >= current.slot.closesAt) throw conflict("OUTSIDE_SHIFT", "Attendance for this shift isn't open right now.");
    const [profile] = await app.db.select({ photoNoticeAt: employeeProfiles.photoNoticeAt }).from(employeeProfiles).where(eq(employeeProfiles.id, actor.employeeId));
    if (!profile?.photoNoticeAt) throw conflict("NOTICE_REQUIRED", "Read the photo notice before recording attendance.");
    const [used] = await app.db.select({ id: attendanceMedia.id }).from(attendanceMedia).where(and(eq(attendanceMedia.organizationId, actor.organizationId), eq(attendanceMedia.sha256, claim.sha256)));
    if (used) throw photoReused();
    try {
      session = await app.db.transaction(async (tx) => {
        const day = await lockDay(tx, actor, current.slot);
        const next = nextEvent((await eventsOf(tx, [day.id])).get(day.id)!, day.halfDay);
        if (next !== claim.event || day.approval !== "NOT_READY") throw outOfSequence(next);
        const [row] = await tx.insert(sessions).values({
          organizationId: actor.organizationId, employeeId: actor.employeeId, dayId: day.id, eventType: claim.event, idempotencyKey,
          issuedAt: now, expiresAt: new Date(now.getTime() + SESSION_MINUTES * 60_000), sha256: claim.sha256, bytes: claim.bytes, contentType: claim.contentType,
        }).returning();
        return row!;
      });
    } catch (error) {
      if (violatedConstraint(error) !== "attendance_upload_sessions_key") throw error;
      session = (await find())!;
    }
  }
  if (session.sha256 !== claim.sha256 || session.eventType !== claim.event || session.bytes !== claim.bytes || session.contentType !== claim.contentType) {
    throw invalid("KEY_REUSED", "This request was already used for a different photo.");
  }
  const [done] = await app.db.select({ id: attendanceEvents.id }).from(attendanceEvents).where(eq(attendanceEvents.uploadSessionId, session.id));
  if (!done && session.expiresAt <= now) throw expired();
  return {
    sessionId: session.id, occurredAt: session.issuedAt.toISOString(), expiresAt: session.expiresAt.toISOString(), recorded: Boolean(done),
    uploadUrl: await app.storage.uploadUrl(stagingKey(session), session.contentType, session.bytes),
  };
}

const expired = () => conflict("UPLOAD_EXPIRED", "That took longer than ten minutes, so the time has passed. Send it again to record the time now.");
const photoReused = () => conflict("PHOTO_REUSED", "This exact photo was already used. Take a new one.");
const badPhoto = () => invalid("BAD_PHOTO", "The photo didn't arrive intact. Take it again.");

/** iPhones can't make WebP themselves and send JPEG, so those are converted here. Every stored photo is WebP under the limit. */
async function toWebp(bytes: Buffer) {
  for (const quality of [80, 65, 50]) {
    const webp = await sharp(bytes).webp({ quality }).toBuffer();
    if (webp.length <= MAX_PHOTO_BYTES) return webp;
  }
  throw badPhoto();
}

/** Judges the bytes themselves; nothing the browser claimed about them is trusted. */
async function inspect(bytes: Buffer, session: Session) {
  if (bytes.length !== session.bytes || createHash("sha256").update(bytes).digest("hex") !== session.sha256) throw badPhoto();
  try {
    const image = sharp(bytes, { limitInputPixels: MAX_SIDE * MAX_SIDE, failOn: "error", sequentialRead: true });
    const { format, width, height, exif, pages } = await image.metadata();
    if (`image/${format}` !== session.contentType || !width || !height || Math.max(width, height) > MAX_SIDE || Math.min(width, height) < 64 || exif || (pages ?? 1) > 1) throw badPhoto();
    await image.raw().toBuffer();
    return { width, height, webp: format === "webp" ? bytes : await toWebp(bytes) };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw badPhoto();
  }
}

export async function finalize(app: FastifyInstance, request: FastifyRequest, actor: Actor, sessionId: string) {
  const [session] = await app.db.select().from(sessions).where(and(eq(sessions.id, sessionId), eq(sessions.employeeId, actor.employeeId)));
  if (!session) throw notFound("Upload");
  const recorded = async () => (await app.db.select({ id: attendanceEvents.id }).from(attendanceEvents).where(eq(attendanceEvents.uploadSessionId, session.id))).length > 0;
  if (await recorded()) return today(app, actor);
  if (session.expiresAt <= app.now()) throw expired();

  // No database lock is held while talking to storage.
  const bytes = await app.storage.read(stagingKey(session), MAX_PHOTO_BYTES);
  if (bytes === null) throw conflict("PHOTO_NOT_UPLOADED", "The photo hasn't arrived yet. Send it again.");
  if (bytes === "too-large") throw badPhoto();
  const { width, height, webp } = await inspect(bytes, session);
  await app.storage.writeOnce(finalKey(session), webp, "image/webp");

  try {
    await app.db.transaction(async (tx) => {
      const [day] = await tx.select().from(attendanceDays).where(eq(attendanceDays.id, session.dayId)).for("update");
      const times = (await eventsOf(tx, [session.dayId])).get(session.dayId)!;
      if (times[session.eventType] === session.issuedAt.toISOString() && (await tx.select({ id: attendanceEvents.id }).from(attendanceEvents).where(eq(attendanceEvents.uploadSessionId, session.id))).length > 0) return;
      const next = nextEvent(times, day!.halfDay);
      if (next !== session.eventType || day!.approval !== "NOT_READY") throw outOfSequence(next);
      const retainUntil = new Date(session.issuedAt);
      retainUntil.setUTCMonth(retainUntil.getUTCMonth() + RETENTION_MONTHS);
      const [media] = await tx.insert(attendanceMedia).values({
        organizationId: session.organizationId, objectKey: finalKey(session), sha256: session.sha256, bytes: webp.length, width, height, retainUntil,
      }).returning({ id: attendanceMedia.id });
      const [event] = await tx.insert(attendanceEvents).values({
        organizationId: session.organizationId, dayId: session.dayId, eventType: session.eventType, occurredAt: session.issuedAt, finalizedAt: app.now(),
        uploadSessionId: session.id, mediaId: media!.id, requestId: request.id, userAgent: request.headers["user-agent"]?.slice(0, 400), ip: request.ip,
      }).returning({ id: attendanceEvents.id });
      const finished = session.eventType === "FINAL_CHECK_OUT";
      await tx.update(attendanceDays).set({ progress: PROGRESS_AFTER[session.eventType], ...(finished && { approval: "PENDING" as const }) }).where(eq(attendanceDays.id, session.dayId));
      await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: "attendance.recorded", targetType: "attendance_event", targetId: event!.id, details: { event: session.eventType } });
    });
  } catch (error) {
    if (await recorded()) return today(app, actor);
    // Nothing points at this copy, so it must not linger.
    await app.storage.remove(finalKey(session)).catch((cause: unknown) => request.log.warn({ err: cause }, "could not remove an unused photo"));
    throw violatedConstraint(error) === "attendance_media_org_sha_key" ? photoReused() : error;
  }
  await app.storage.remove(stagingKey(session)).catch((cause: unknown) => request.log.warn({ err: cause }, "could not remove a staged photo"));
  return today(app, actor);
}

/** One's own finished days, newest first, each with the last thing a reviewer said about it. */
export async function history(app: FastifyInstance, actor: Actor, before: string | undefined, limit: number) {
  await closeOverdueDays(app.db, actor.organizationId, app.now());
  const rows = await app.db.select().from(attendanceDays)
    .where(and(eq(attendanceDays.employeeId, actor.employeeId), ne(attendanceDays.approval, "NOT_READY"), before ? lt(attendanceDays.workDate, before) : undefined))
    .orderBy(desc(attendanceDays.workDate)).limit(limit + 1);
  const items = rows.slice(0, limit);
  const ids = items.map((d) => d.id);
  const [events, notes] = [await eventsOf(app.db, ids), ids.length === 0 ? [] : await app.db.selectDistinctOn([attendanceReviews.dayId], { dayId: attendanceReviews.dayId, note: attendanceReviews.note })
    .from(attendanceReviews).where(and(inArray(attendanceReviews.dayId, ids), inArray(attendanceReviews.kind, ["REJECTED", "ASKED"]))).orderBy(attendanceReviews.dayId, desc(attendanceReviews.revision))];
  return {
    items: items.map((day) => ({ ...summarize(day, events.get(day.id)!), reviewerNote: day.approval === "REJECTED" || day.approval === "CLARIFICATION" ? (notes.find((n) => n.dayId === day.id)?.note ?? null) : null })),
    nextBefore: rows.length > limit ? items.at(-1)!.workDate : null,
  };
}
