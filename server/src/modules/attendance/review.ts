/** Looking at days and deciding on them. Recorded events are never touched here. */
import { and, asc, count, desc, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Transaction } from "../../database/client.js";
import { attendanceDays, attendanceEvents, attendanceReviews, attendanceUploadSessions, auditLogs, employeeProfiles, roles, teamMemberships, teams, userRoles, users } from "../../database/schema.js";
import { audit } from "../../shared/audit.js";
import { AppError, conflict, invalid, notFound } from "../../shared/errors.js";
import { dateIn } from "../../shared/dates.js";
import type { Actor } from "../../types.js";
import { liveBills } from "../payouts/live.js";
import { closeOverdueDays, currentDays, eventsOf, othersInScope, presentSlot, summarize, noticesOf, type DayRow } from "./days.js";
import { photosOf } from "./recording.js";
import { flagsFor, isOrdered, workedMinutes, type Times } from "./rules.js";

const MAX_SPAN = 20 * 3_600_000;
const person = { id: employeeProfiles.id, fullName: employeeProfiles.fullName, jobTitle: employeeProfiles.jobTitle, employeeCode: users.employeeCode };

export async function reviewQueue(app: FastifyInstance, actor: Actor, view: "open" | "decided", offset: number, limit: number) {
  await closeOverdueDays(app.db, actor.organizationId, app.now());
  const where = and(
    eq(attendanceDays.organizationId, actor.organizationId), othersInScope(app.db, actor, sql`${attendanceDays.workDate}`),
    inArray(attendanceDays.approval, view === "open" ? ["PENDING", "CLARIFICATION"] : ["APPROVED", "REJECTED"]),
  );
  const order = view === "open" ? asc : desc;
  const [rows, [total]] = [
    await app.db.select({ day: attendanceDays, person }).from(attendanceDays)
      .innerJoin(employeeProfiles, eq(employeeProfiles.id, attendanceDays.employeeId)).innerJoin(users, eq(users.id, employeeProfiles.userId))
      .where(where).orderBy(order(attendanceDays.workDate), asc(employeeProfiles.fullName), asc(attendanceDays.id)).limit(limit).offset(offset),
    await app.db.select({ count: count() }).from(attendanceDays).innerJoin(employeeProfiles, eq(employeeProfiles.id, attendanceDays.employeeId)).where(where),
  ];
  const events = await eventsOf(app.db, rows.map((r) => r.day.id));
  const notices = await noticesOf(app.db, rows.map((r) => r.day));
  return { items: rows.map((r) => ({ ...summarize(r.day, events.get(r.day.id)!, notices.get(r.day.id)), person: r.person })), total: total!.count };
}

/** One day with its photos and full history, for its owner or someone who reviews it. */
export async function dayDetail(app: FastifyInstance, request: FastifyRequest, actor: Actor, id: string) {
  await closeOverdueDays(app.db, actor.organizationId, app.now());
  const [row] = await app.db.select({ day: attendanceDays, person }).from(attendanceDays)
    .innerJoin(employeeProfiles, eq(employeeProfiles.id, attendanceDays.employeeId)).innerJoin(users, eq(users.id, employeeProfiles.userId))
    .where(and(eq(attendanceDays.id, id), eq(attendanceDays.organizationId, actor.organizationId), sql`(${eq(employeeProfiles.id, actor.employeeId)} or ${othersInScope(app.db, actor, sql`${attendanceDays.workDate}`)})`));
  if (!row) throw notFound("Day");
  const own = row.person.id === actor.employeeId;
  const events = (await eventsOf(app.db, [id])).get(id)!;
  const reviews = await app.db.select({ kind: attendanceReviews.kind, note: attendanceReviews.note, times: attendanceReviews.times, minutes: attendanceReviews.minutes, at: attendanceReviews.createdAt, who: employeeProfiles.fullName })
    .from(attendanceReviews).innerJoin(employeeProfiles, eq(employeeProfiles.userId, attendanceReviews.actorUserId)).where(eq(attendanceReviews.dayId, id)).orderBy(asc(attendanceReviews.revision));
  // Started but never completed: evidence for "I tried at 10:01".
  const attempts = await app.db.select({ event: attendanceUploadSessions.eventType, at: attendanceUploadSessions.issuedAt }).from(attendanceUploadSessions)
    .where(and(eq(attendanceUploadSessions.dayId, id), notExists(app.db.select({ one: sql`1` }).from(attendanceEvents).where(eq(attendanceEvents.uploadSessionId, attendanceUploadSessions.id)))))
    .orderBy(asc(attendanceUploadSessions.issuedAt));
  const mayViewPhotos = own || actor.permissions.has("attendance.media.view");
  const photos = mayViewPhotos ? await photosOf(app, id) : {};
  if (!own && Object.keys(photos).length > 0) {
    // An open screen refreshes itself; that is still one viewing, not one per refresh.
    const [recent] = await app.db.select({ id: auditLogs.id }).from(auditLogs).where(and(
      eq(auditLogs.organizationId, actor.organizationId), sql`${auditLogs.createdAt} > now() - interval '10 minutes'`,
      eq(auditLogs.actorUserId, actor.userId), eq(auditLogs.action, "attendance.photos_viewed"), eq(auditLogs.targetId, id),
    )).limit(1);
    if (!recent) await audit(app.db, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: "attendance.photos_viewed", targetType: "attendance_day", targetId: id });
  }
  const last = reviews.findLast((r) => r.kind === "CORRECTION_REQUESTED" || r.kind === "CORRECTED");
  return {
    ...summarize(row.day, events, own ? [] : (await noticesOf(app.db, [row.day])).get(id)), person: row.person, own, photos, bill: (await liveBills(app.db, [id])).get(id) ?? null, requested: last?.kind === "CORRECTION_REQUESTED" ? last.times : null,
    history: reviews.map((r) => ({ kind: r.kind, note: r.note, minutes: r.minutes, at: r.at.toISOString(), who: r.who })),
    attempts: attempts.map((a) => ({ event: a.event, at: a.at.toISOString() })),
  };
}

type Step = { set: Partial<Pick<DayRow, "approval" | "correctedTimes" | "approvedMinutes">>; kind: typeof attendanceReviews.$inferInsert["kind"]; note?: string; times?: Times; minutes?: number };

/** Locks the day, checks it is still the version the person saw, applies one step and records it. */
async function step(app: FastifyInstance, request: FastifyRequest, actor: Actor, id: string, version: number, as: "owner" | "reviewer", decide: (day: DayRow, times: Times, notices: string[]) => Step) {
  await closeOverdueDays(app.db, actor.organizationId, app.now());
  await app.db.transaction(async (tx: Transaction) => {
    const scope = sql`(${eq(employeeProfiles.id, actor.employeeId)} or ${othersInScope(tx, actor, sql`${attendanceDays.workDate}`)})`;
    const [row] = await tx.select({ day: attendanceDays }).from(attendanceDays).innerJoin(employeeProfiles, eq(employeeProfiles.id, attendanceDays.employeeId))
      .where(and(eq(attendanceDays.id, id), eq(attendanceDays.organizationId, actor.organizationId), scope)).for("update", { of: attendanceDays });
    if (!row) throw notFound("Day");
    const { day } = row;
    const own = day.employeeId === actor.employeeId;
    if (as === "reviewer" && own) throw new AppError(403, "OWN_ATTENDANCE", "Someone else has to review your own attendance.");
    if (as === "owner" && !own) throw notFound("Day");
    if (day.version !== version) throw conflict("CHANGED", "This day changed since you opened it. It has been refreshed.");
    if (day.approval === "NOT_READY") throw conflict("DAY_IN_PROGRESS", "This day is still being worked.");
    const { set, ...entry } = decide(day, day.correctedTimes ?? (await eventsOf(tx, [id])).get(id)!, (await noticesOf(tx, [day])).get(id)!);
    const bill = entry.kind === "CORRECTED" && (await liveBills(tx, [id])).get(id);
    if (bill) throw conflict("BILLED", `The bill ${bill.code} is already made from these times. Cancel it first to correct them.`);
    await tx.update(attendanceDays).set({ ...set, version: version + 1 }).where(eq(attendanceDays.id, id));
    await tx.insert(attendanceReviews).values({ organizationId: actor.organizationId, dayId: id, revision: version + 1, actorUserId: actor.userId, createdAt: app.now(), ...entry });
    await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: `attendance.${entry.kind.toLowerCase()}`, targetType: "attendance_day", targetId: id, details: { revision: version + 1 } });
  });
}

const undecided = (day: DayRow) => {
  if (day.approval !== "PENDING" && day.approval !== "CLARIFICATION") throw conflict("ALREADY_DECIDED", "This day is already decided. Correct its times to change it.");
};

export async function approve(app: FastifyInstance, request: FastifyRequest, actor: Actor, id: string, version: number, onlyClean = false) {
  await step(app, request, actor, id, version, "reviewer", (day, times, notices) => {
    undecided(day);
    if (!isOrdered(times, day.halfDay)) throw invalid("INCOMPLETE", "Missing times have to be corrected before this day can be approved.");
    if (onlyClean && (day.approval !== "PENDING" || notices.length + flagsFor(day, times).length > 0)) throw invalid("NOT_CLEAN", "This day needs a look before it is approved.");
    const minutes = workedMinutes(times);
    return { set: { approval: "APPROVED", approvedMinutes: minutes }, kind: "APPROVED", times, minutes };
  });
}

/** Each day stands alone, so one that changed meanwhile does not hold up the rest. */
export async function approveClean(app: FastifyInstance, request: FastifyRequest, actor: Actor, days: { id: string; version: number }[]) {
  let approved = 0;
  for (const { id, version } of days) {
    try {
      await approve(app, request, actor, id, version, true);
      approved++;
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
    }
  }
  return { approved, skipped: days.length - approved };
}

export const reject = (app: FastifyInstance, request: FastifyRequest, actor: Actor, id: string, version: number, note: string) =>
  step(app, request, actor, id, version, "reviewer", (day) => { undecided(day); return { set: { approval: "REJECTED" }, kind: "REJECTED", note }; });

export const ask = (app: FastifyInstance, request: FastifyRequest, actor: Actor, id: string, version: number, note: string) =>
  step(app, request, actor, id, version, "reviewer", (day) => { undecided(day); return { set: { approval: "CLARIFICATION" }, kind: "ASKED", note }; });

export const reply = (app: FastifyInstance, request: FastifyRequest, actor: Actor, id: string, version: number, note: string) =>
  step(app, request, actor, id, version, "owner", (day) => {
    if (day.approval !== "CLARIFICATION") throw conflict("NO_QUESTION", "There is no open question on this day.");
    return { set: { approval: "PENDING" }, kind: "REPLIED", note };
  });

function requireSensibleTimes(day: DayRow, times: Times, now: Date) {
  const [first, last] = [Date.parse(times.MORNING_CHECK_IN ?? ""), Date.parse(times.FINAL_CHECK_OUT ?? "")];
  if (!isOrdered(times, day.halfDay) || last - first > MAX_SPAN) throw invalid("TIMES_OUT_OF_ORDER", "Each time must be later than the one before it.");
  if (last > now.getTime()) throw invalid("TIMES_IN_FUTURE", "Times can't be in the future.");
  if (first < day.opensAt.getTime() - 86_400_000 / 2 || first > day.closesAt.getTime()) throw invalid("TIMES_OUTSIDE_DAY", "These times don't belong to this day.");
}

export const requestCorrection = (app: FastifyInstance, request: FastifyRequest, actor: Actor, id: string, version: number, times: Times, note: string) =>
  step(app, request, actor, id, version, "owner", (day) => {
    if (day.approval === "APPROVED") throw conflict("ALREADY_DECIDED", "This day is approved. Ask your admin if something is wrong.");
    requireSensibleTimes(day, times, app.now());
    return { set: { approval: "PENDING" }, kind: "CORRECTION_REQUESTED", note, times };
  });

/** An approved day stays approved with its new total; a rejected one comes back for a decision. */
export const correct = (app: FastifyInstance, request: FastifyRequest, actor: Actor, id: string, version: number, times: Times, note: string) =>
  step(app, request, actor, id, version, "reviewer", (day) => {
    requireSensibleTimes(day, times, app.now());
    const minutes = workedMinutes(times);
    const approved = day.approval === "APPROVED";
    return { set: { correctedTimes: times, approvedMinutes: approved ? minutes : null, ...(!approved && { approval: "PENDING" as const }) }, kind: "CORRECTED", note, times, minutes };
  });

/** Where everyone in scope stands right now. No photos here; those are opened per day and logged. */
export async function live(app: FastifyInstance, actor: Actor) {
  const now = app.now();
  await closeOverdueDays(app.db, actor.organizationId, now);
  const people = await app.db.select({ ...person, team: teams.name }).from(employeeProfiles)
    .innerJoin(users, eq(users.id, employeeProfiles.userId)).innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId))
    .leftJoin(teamMemberships, and(eq(teamMemberships.employeeId, employeeProfiles.id), eq(teamMemberships.kind, "member"), isNull(teamMemberships.validTo)))
    .leftJoin(teams, eq(teams.id, teamMemberships.teamId))
    .where(and(eq(employeeProfiles.organizationId, actor.organizationId), eq(users.status, "active"), inArray(roles.panel, ["manager", "employee"]), othersInScope(app.db, actor, dateIn(actor.timeZone, now))))
    .orderBy(asc(employeeProfiles.fullName));
  const current = await currentDays(app.db, actor.organizationId, actor.timeZone, people.map((p) => p.id), now);
  const events = await eventsOf(app.db, [...current.values()].flatMap(({ current: c }) => (c?.day ? [c.day.id] : [])));
  return {
    serverNow: now.toISOString(),
    people: people.map((p) => {
      const { current: c, away } = current.get(p.id)!;
      return { person: { id: p.id, fullName: p.fullName, jobTitle: p.jobTitle, employeeCode: p.employeeCode }, team: p.team, shift: c ? presentSlot(c.slot) : null, away: away && { kind: away.kind, name: away.kind === "HOLIDAY" ? away.name : "On leave" }, dayId: c?.day?.id ?? null, recorded: c?.day ? events.get(c.day.id)! : {} };
    }),
  };
}
