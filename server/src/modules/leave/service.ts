/** Requesting leave, deciding on it, and what is left of each allowance. */
import { and, asc, count, desc, eq, exists, gt, gte, inArray, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Executor, Transaction } from "../../database/client.js";
import {
  attendanceDays, attendanceEvents, employeeProfiles, holidays, leaveDays, leaveRequests, leaveTypes, shiftAssignments, shifts, teamMemberships, users,
} from "../../database/schema.js";
import { audit } from "../../shared/audit.js";
import { dateIn } from "../../shared/dates.js";
import { AppError, conflict, invalid, notFound, violatedConstraint } from "../../shared/errors.js";
import type { Actor } from "../../types.js";
import { othersInScope, shiftFor } from "../attendance/days.js";
import { addDays, halve, isoWeekday, type HalfDay } from "../attendance/rules.js";
import { holidaysBetween } from "./calendar.js";

const BACKDATE_DAYS = 30;
export type Period = { startsOn: string; endsOn: string; halfDay: HalfDay | null };

const isWorkingDay = sql`not exists (select 1 from ${holidays} where ${holidays.organizationId} = ${leaveDays.organizationId} and ${holidays.date} = ${leaveDays.workDate})`;
const portions = sql<number>`coalesce(sum(${leaveDays.portion}), 0)::float8`;

/** The dates in a period on which this person has a shift, holidays included. */
async function shiftDates(db: Executor, organizationId: string, employeeId: string, { startsOn, endsOn }: Period) {
  const everyShift = await db.select().from(shifts).where(eq(shifts.organizationId, organizationId));
  const assignments = await db.select().from(shiftAssignments).where(and(eq(shiftAssignments.employeeId, employeeId), lte(shiftAssignments.validFrom, endsOn), or(isNull(shiftAssignments.validTo), gt(shiftAssignments.validTo, startsOn))));
  const dates: string[] = [];
  for (let date = startsOn; date <= endsOn; date = addDays(date, 1)) {
    if (shiftFor(everyShift, assignments, employeeId, date)?.workingDays.includes(isoWeekday(date))) dates.push(date);
  }
  return dates;
}

/** Days used and asked for, per person, type and calendar year. */
const usageOf = async (db: Executor, employeeIds: string[]) => employeeIds.length === 0 ? [] : db.select({
  employeeId: leaveRequests.employeeId, typeId: leaveRequests.typeId, status: leaveRequests.status, year: sql<number>`extract(year from ${leaveDays.workDate})::int`, days: portions,
}).from(leaveRequests).innerJoin(leaveDays, eq(leaveDays.requestId, leaveRequests.id))
  .where(and(inArray(leaveRequests.employeeId, employeeIds), inArray(leaveRequests.status, ["PENDING", "APPROVED"]), isWorkingDay))
  .groupBy(leaveRequests.employeeId, leaveRequests.typeId, leaveRequests.status, sql`4`);

function balance(usage: Awaited<ReturnType<typeof usageOf>>, employeeId: string, type: { id: string; yearlyDays: number | null }, year: number) {
  const sum = (status: string) => usage.filter((u) => u.employeeId === employeeId && u.typeId === type.id && u.year === year && u.status === status).reduce((n, u) => n + u.days, 0);
  const [used, pending] = [sum("APPROVED"), sum("PENDING")];
  return { used, pending, remaining: type.yearlyDays === null ? null : type.yearlyDays - used - pending };
}

export async function balances(app: FastifyInstance, actor: Actor, year: number) {
  const types = await app.db.select().from(leaveTypes).where(eq(leaveTypes.organizationId, actor.organizationId)).orderBy(asc(leaveTypes.name));
  const usage = await usageOf(app.db, [actor.employeeId]);
  return types.map((type) => ({ type: { id: type.id, name: type.name, paid: type.paid }, yearlyDays: type.yearlyDays, active: type.active, ...balance(usage, actor.employeeId, type, year) }))
    .filter((row) => row.active || row.used + row.pending > 0);
}

/** What a request would cost, so the form can say it before anything is sent. */
export async function measure(app: FastifyInstance, actor: Actor, period: Period) {
  requirePeriod(app, actor, period);
  const dates = await shiftDates(app.db, actor.organizationId, actor.employeeId, period);
  const free = (await holidaysBetween(app.db, actor.organizationId, period.startsOn, period.endsOn)).filter((holiday) => dates.includes(holiday.date));
  return { days: (dates.length - free.length) * (period.halfDay ? 0.5 : 1), holidays: free.map(({ date, name }) => ({ date, name })) };
}

function requirePeriod(app: FastifyInstance, actor: Actor, { startsOn, endsOn, halfDay }: Period) {
  const today = dateIn(actor.timeZone, app.now());
  if (actor.role.panel === "admin") throw conflict("NOT_SCHEDULED", "Admins have no shifts, so there is no leave to request.");
  if (endsOn < startsOn) throw invalid("BAD_PERIOD", "The last day can't be before the first.");
  if (halfDay && startsOn !== endsOn) throw invalid("BAD_PERIOD", "Half a day can only be requested for a single date.");
  if (startsOn < addDays(today, -BACKDATE_DAYS)) throw invalid("TOO_FAR_BACK", `Leave can be requested for at most ${BACKDATE_DAYS} days back.`);
  if (Number(endsOn.slice(0, 4)) > Number(today.slice(0, 4)) + 1) throw invalid("TOO_FAR_AHEAD", "Leave can be requested until the end of next year.");
}

export type NewRequest = Period & { typeId: string; note: string | null };

export async function requestLeave(app: FastifyInstance, request: FastifyRequest, actor: Actor, input: NewRequest) {
  requirePeriod(app, actor, input);
  const id = await app.db.transaction(async (tx) => {
    // One request at a time per person, so two cannot both spend the last day.
    const [profile] = await tx.select({ joinedOn: employeeProfiles.joinedOn }).from(employeeProfiles).where(eq(employeeProfiles.id, actor.employeeId)).for("update");
    if (input.startsOn < profile!.joinedOn) throw invalid("BEFORE_JOINING", "This is before you joined.");
    const [type] = await tx.select().from(leaveTypes).where(and(eq(leaveTypes.id, input.typeId), eq(leaveTypes.organizationId, actor.organizationId), eq(leaveTypes.active, true)));
    if (!type) throw notFound("Leave type");
    const dates = await shiftDates(tx, actor.organizationId, actor.employeeId, input);
    const free = new Set((await holidaysBetween(tx, actor.organizationId, input.startsOn, input.endsOn)).map((holiday) => holiday.date));
    if (dates.every((date) => free.has(date))) throw invalid("NO_WORKING_DAYS", "You have no shift on these dates, so no leave is needed.");
    const { startsOn, endsOn, halfDay, note } = input;
    const [row] = await tx.insert(leaveRequests).values({ organizationId: actor.organizationId, employeeId: actor.employeeId, typeId: type.id, startsOn, endsOn, halfDay, note, createdAt: app.now() }).returning({ id: leaveRequests.id });
    await tx.insert(leaveDays).values(dates.map((workDate) => ({ requestId: row!.id, organizationId: actor.organizationId, workDate, portion: halfDay ? 0.5 : 1 })));
    const usage = await usageOf(tx, [actor.employeeId]);
    for (const year of new Set(dates.map((date) => Number(date.slice(0, 4))))) {
      const { remaining } = balance(usage, actor.employeeId, type, year);
      if (remaining !== null && remaining < 0) throw conflict("NOT_ENOUGH_LEAVE", `This is ${-remaining} ${remaining === -1 ? "day" : "days"} more ${type.name.toLowerCase()} than you have left in ${year}.`);
    }
    await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: "leave.requested", targetType: "leave_request", targetId: row!.id, details: { startsOn, endsOn, halfDay } });
    return row!.id;
  }).catch((error: unknown) => {
    if (violatedConstraint(error) === "leave_requests_no_overlap") throw conflict("OVERLAPS", "You already have leave requested on one of these dates.");
    throw error;
  });
  return (await list(app, eq(leaveRequests.id, id), 0, 1))[0]!;
}

const decider = alias(employeeProfiles, "decider");

async function list(app: FastifyInstance, where: SQL | undefined, offset: number, limit: number, order = desc(leaveRequests.startsOn)) {
  const rows = await app.db.select({
    request: leaveRequests, type: { id: leaveTypes.id, name: leaveTypes.name, paid: leaveTypes.paid }, yearlyDays: leaveTypes.yearlyDays, decidedBy: decider.fullName,
    person: { id: employeeProfiles.id, fullName: employeeProfiles.fullName, jobTitle: employeeProfiles.jobTitle, employeeCode: users.employeeCode },
  }).from(leaveRequests).innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.typeId)).innerJoin(employeeProfiles, eq(employeeProfiles.id, leaveRequests.employeeId))
    .innerJoin(users, eq(users.id, employeeProfiles.userId)).leftJoin(decider, eq(decider.userId, leaveRequests.decidedBy))
    .where(where).orderBy(order, asc(leaveRequests.id)).limit(limit).offset(offset);
  const ids = rows.map((row) => row.request.id);
  const totals = ids.length === 0 ? [] : await app.db.select({ id: leaveDays.requestId, days: portions }).from(leaveDays).where(and(inArray(leaveDays.requestId, ids), isWorkingDay)).groupBy(leaveDays.requestId);
  return rows.map(({ request: { id, employeeId, startsOn, endsOn, halfDay, note, status, decisionNote, version, createdAt }, ...rest }) => ({
    id, employeeId, startsOn, endsOn, halfDay, note, status, decisionNote, version, createdAt: createdAt.toISOString(), days: totals.find((t) => t.id === id)?.days ?? 0, ...rest,
  }));
}

const total = async (app: FastifyInstance, where: SQL | undefined) =>
  (await app.db.select({ count: count() }).from(leaveRequests).innerJoin(employeeProfiles, eq(employeeProfiles.id, leaveRequests.employeeId)).innerJoin(users, eq(users.id, employeeProfiles.userId)).where(where))[0]!.count;

export async function ownRequests(app: FastifyInstance, actor: Actor, offset: number, limit: number) {
  const where = eq(leaveRequests.employeeId, actor.employeeId);
  return { items: await list(app, where, offset, limit), total: await total(app, where) };
}

const inScope = (db: Executor, app: FastifyInstance, actor: Actor) => and(eq(leaveRequests.organizationId, actor.organizationId), othersInScope(db, actor, dateIn(actor.timeZone, app.now())));

/** Requests with what a reviewer needs to decide: what is left, who else is away, and work already recorded on those dates. */
async function withContext(app: FastifyInstance, items: Awaited<ReturnType<typeof list>>) {
  if (items.length === 0) return [];
  const usage = await usageOf(app.db, [...new Set(items.map((item) => item.employeeId))]);
  const ids = items.map((item) => item.id);
  const other = alias(leaveRequests, "other");
  const [mine, theirs] = [alias(teamMemberships, "mine"), alias(teamMemberships, "theirs")];
  const teammates = await app.db.selectDistinct({ id: leaveRequests.id, name: employeeProfiles.fullName }).from(leaveRequests)
    .innerJoin(mine, and(eq(mine.employeeId, leaveRequests.employeeId), eq(mine.kind, "member"), isNull(mine.validTo)))
    .innerJoin(theirs, and(eq(theirs.teamId, mine.teamId), eq(theirs.kind, "member"), isNull(theirs.validTo), ne(theirs.employeeId, mine.employeeId)))
    .innerJoin(other, and(eq(other.employeeId, theirs.employeeId), eq(other.status, "APPROVED"), lte(other.startsOn, leaveRequests.endsOn), gte(other.endsOn, leaveRequests.startsOn)))
    .innerJoin(employeeProfiles, eq(employeeProfiles.id, theirs.employeeId)).where(inArray(leaveRequests.id, ids)).orderBy(asc(employeeProfiles.fullName));
  const worked = await app.db.select({ id: leaveRequests.id, date: attendanceDays.workDate }).from(leaveRequests)
    .innerJoin(attendanceDays, and(eq(attendanceDays.employeeId, leaveRequests.employeeId), gte(attendanceDays.workDate, leaveRequests.startsOn), lte(attendanceDays.workDate, leaveRequests.endsOn), sql`(${leaveRequests.halfDay} is null or ${attendanceDays.halfDay} is distinct from ${leaveRequests.halfDay})`))
    .where(and(inArray(leaveRequests.id, ids), exists(app.db.select({ one: sql`1` }).from(attendanceEvents).where(eq(attendanceEvents.dayId, attendanceDays.id))))).orderBy(asc(attendanceDays.workDate));
  return items.map((item) => ({
    ...item, remaining: balance(usage, item.employeeId, { id: item.type.id, yearlyDays: item.yearlyDays }, Number(item.startsOn.slice(0, 4))).remaining,
    alsoAway: teammates.filter((t) => t.id === item.id).map((t) => t.name), worked: worked.filter((w) => w.id === item.id).map((w) => w.date),
  }));
}

export async function leaveQueue(app: FastifyInstance, actor: Actor, view: "open" | "decided", offset: number, limit: number) {
  const where = and(inScope(app.db, app, actor), view === "open" ? and(eq(leaveRequests.status, "PENDING"), eq(users.status, "active")) : ne(leaveRequests.status, "PENDING"));
  return { items: await withContext(app, await list(app, where, offset, limit, view === "open" ? asc(leaveRequests.startsOn) : desc(leaveRequests.startsOn))), total: await total(app, where) };
}

type Decision = { status: "APPROVED" | "REJECTED" | "CANCELLED"; note?: string };

/** A reviewer's step: approve or reject what is pending, or cancel what was approved. */
export async function decide(app: FastifyInstance, request: FastifyRequest, actor: Actor, id: string, version: number, { status, note }: Decision) {
  await app.db.transaction(async (tx) => {
    const [row] = await tx.select({ leave: leaveRequests }).from(leaveRequests).innerJoin(employeeProfiles, eq(employeeProfiles.id, leaveRequests.employeeId))
      .where(and(eq(leaveRequests.id, id), eq(leaveRequests.organizationId, actor.organizationId), or(eq(leaveRequests.employeeId, actor.employeeId), inScope(tx, app, actor)))).for("update", { of: leaveRequests });
    if (!row) throw notFound("Leave request");
    const { leave } = row;
    if (leave.employeeId === actor.employeeId) throw new AppError(403, "OWN_LEAVE", "Someone else has to decide on your own leave.");
    if (leave.version !== version) throw changed();
    if (leave.status !== (status === "CANCELLED" ? "APPROVED" : "PENDING")) throw conflict("ALREADY_DECIDED", "This request is already decided.");
    await tx.update(leaveRequests).set({ status, decidedBy: actor.userId, decidedAt: app.now(), decisionNote: note ?? null, version: version + 1 }).where(eq(leaveRequests.id, id));
    if (status === "APPROVED" && leave.halfDay === "SECOND") await endEarly(tx, leave.employeeId, leave.startsOn);
    await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: `leave.${status.toLowerCase()}`, targetType: "leave_request", targetId: id });
  });
  return (await withContext(app, await list(app, eq(leaveRequests.id, id), 0, 1)))[0]!;
}

const changed = () => conflict("CHANGED", "This request changed since you opened it. It has been refreshed.");

/** Afternoon leave approved while the person is at work: their day now ends at the middle. After lunch has started it stays as it is and is flagged. */
async function endEarly(tx: Transaction, employeeId: string, workDate: string) {
  const [day] = await tx.select().from(attendanceDays).where(and(eq(attendanceDays.employeeId, employeeId), eq(attendanceDays.workDate, workDate))).for("update");
  if (day?.progress !== "WORKING_MORNING" || day.halfDay || day.approval !== "NOT_READY") return;
  const { shiftEndsAt, closesAt, plannedLunchMinutes, halfDay } = halve(day, "SECOND");
  await tx.update(attendanceDays).set({ shiftEndsAt, closesAt, plannedLunchMinutes, halfDay }).where(eq(attendanceDays.id, day.id));
}

/** The person's own way out: any time while pending, and before the first day once approved. */
export async function cancelOwn(app: FastifyInstance, request: FastifyRequest, actor: Actor, id: string, version: number) {
  await app.db.transaction(async (tx) => {
    const [leave] = await tx.select().from(leaveRequests).where(and(eq(leaveRequests.id, id), eq(leaveRequests.employeeId, actor.employeeId))).for("update");
    if (!leave) throw notFound("Leave request");
    if (leave.version !== version) throw changed();
    if (leave.status !== "PENDING" && leave.status !== "APPROVED") throw conflict("ALREADY_DECIDED", "This request is already closed.");
    if (leave.status === "APPROVED" && leave.startsOn <= dateIn(actor.timeZone, app.now())) throw conflict("LEAVE_STARTED", "This leave has started. Ask your manager or admin to withdraw it.");
    await tx.update(leaveRequests).set({ status: "CANCELLED", version: version + 1 }).where(eq(leaveRequests.id, id));
    await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: "leave.withdrawn", targetType: "leave_request", targetId: id });
  });
  return (await list(app, eq(leaveRequests.id, id), 0, 1))[0]!;
}
