/** Attendance as records to look up: a table over any period, and one person's month. */
import { and, asc, desc, eq, gt, gte, ilike, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { FastifyInstance } from "fastify";
import { attendanceDays, employeeProfiles, shiftAssignments, shifts, teamMemberships, users } from "../../database/schema.js";
import { dateIn } from "../../shared/dates.js";
import { invalid } from "../../shared/errors.js";
import type { Actor } from "../../types.js";
import { getVisiblePerson } from "../employees/service.js";
import { approvedLeave, holidaysBetween } from "../leave/calendar.js";
import { liveBills, withoutBill } from "../payouts/live.js";
import { closeOverdueDays, eventsOf, noticesOf, othersInScope, shiftFor, summarize, type DayRow } from "./days.js";
import { addDays, halve, slotOn } from "./rules.js";

const MAX_DAYS = 366;
type Query = { from: string; to: string; search?: string; approval?: DayRow["approval"]; unbilled?: boolean; offset: number; limit: number };

export function requirePeriod(from: string, to: string) {
  if (to < from) throw invalid("DATES_OUT_OF_ORDER", "The last date can't be before the first.");
  if (addDays(from, MAX_DAYS) <= to) throw invalid("PERIOD_TOO_LONG", "Choose at most one year.");
}

async function summaries(app: FastifyInstance, days: DayRow[]) {
  const [events, notices] = [await eventsOf(app.db, days.map((day) => day.id)), await noticesOf(app.db, days)];
  const bills = await liveBills(app.db, days.map((day) => day.id));
  return days.map((day) => ({ ...summarize(day, events.get(day.id)!, notices.get(day.id)), bill: bills.get(day.id) ?? null }));
}

export async function records(app: FastifyInstance, actor: Actor, { from, to, search, approval, unbilled, offset, limit }: Query) {
  requirePeriod(from, to);
  await closeOverdueDays(app.db, actor.organizationId, app.now());
  const term = search ? `%${search.replace(/[\\%_]/g, "\\$&")}%` : null;
  const where = and(
    eq(attendanceDays.organizationId, actor.organizationId), othersInScope(app.db, actor, sql`${attendanceDays.workDate}`), sql`${attendanceDays.progress} <> 'NOT_STARTED'`,
    gte(attendanceDays.workDate, from), lte(attendanceDays.workDate, to), approval ? eq(attendanceDays.approval, approval) : undefined, unbilled ? withoutBill(app.db) : undefined,
    term ? or(ilike(employeeProfiles.fullName, term), ilike(users.employeeCode, term)) : undefined,
  );
  const rows = await app.db.select({ day: attendanceDays, person: { id: employeeProfiles.id, fullName: employeeProfiles.fullName, jobTitle: employeeProfiles.jobTitle, employeeCode: users.employeeCode, deleted: sql<boolean>`${users.status} = 'deleted'` } }).from(attendanceDays)
    .innerJoin(employeeProfiles, eq(employeeProfiles.id, attendanceDays.employeeId)).innerJoin(users, eq(users.id, employeeProfiles.userId))
    .where(where).orderBy(desc(attendanceDays.workDate), asc(employeeProfiles.fullName), asc(attendanceDays.id)).limit(limit).offset(offset);
  const [totals] = await app.db.select({
    days: sql<number>`count(*)::int`, approved: sql<number>`(count(*) filter (where ${attendanceDays.approval} = 'APPROVED'))::int`,
    approvedMinutes: sql<number>`coalesce(sum(${attendanceDays.approvedMinutes}), 0)::int`, foodCost: sql<number>`coalesce(sum(${attendanceDays.foodCost}), 0)::float8`,
  }).from(attendanceDays).innerJoin(employeeProfiles, eq(employeeProfiles.id, attendanceDays.employeeId)).innerJoin(users, eq(users.id, employeeProfiles.userId)).where(where);
  const days = await summaries(app, rows.map((row) => row.day));
  return { items: days.map((day, i) => ({ ...day, person: rows[i]!.person })), totals: totals! };
}

type Periods = Map<string, { from: string; to: string | null }[]>;
/** For a manager, when each person was on their teams. Null means every date is open to them. */
export async function visiblePeriods(app: FastifyInstance, actor: Actor, employeeId?: string): Promise<Periods | null> {
  if (actor.permissions.has("attendance.read.all")) return null;
  const leader = alias(teamMemberships, "leader");
  const rows = await app.db.select({ employeeId: teamMemberships.employeeId, from: teamMemberships.validFrom, to: teamMemberships.validTo }).from(teamMemberships)
    .innerJoin(leader, and(eq(leader.teamId, teamMemberships.teamId), eq(leader.kind, "manager"), isNull(leader.validTo), eq(leader.employeeId, actor.employeeId)))
    .where(and(eq(teamMemberships.kind, "member"), ne(teamMemberships.employeeId, actor.employeeId), employeeId ? eq(teamMemberships.employeeId, employeeId) : undefined));
  return Map.groupBy(rows, (row) => row.employeeId);
}

type Kind = "WORKED" | "ABSENT" | "LEAVE" | "HOLIDAY" | "OFF" | "EXPECTED" | "UPCOMING";
export type DayEntry = { date: string; kind: Kind; label: string | null; day: Awaited<ReturnType<typeof summaries>>[number] | null };
type Someone = { id: string; joinedOn: string; status: string; role: { panel: string } };

/** Every date of a period for each person: what was recorded, or why nothing was. */
export async function dayEntries(app: FastifyInstance, actor: Actor, people: Someone[], first: string, last: string, periods: Periods | null) {
  const now = app.now();
  const today = dateIn(actor.timeZone, now);
  const ids = people.map((person) => person.id);
  if (ids.length === 0) return new Map<string, DayEntry[]>();
  const [rows, everyShift, assignments, leave, free] = [
    await app.db.select().from(attendanceDays).where(and(inArray(attendanceDays.employeeId, ids), sql`${attendanceDays.progress} <> 'NOT_STARTED'`, gte(attendanceDays.workDate, first), lte(attendanceDays.workDate, last))),
    await app.db.select().from(shifts).where(eq(shifts.organizationId, actor.organizationId)),
    Map.groupBy(await app.db.select().from(shiftAssignments).where(and(inArray(shiftAssignments.employeeId, ids), lte(shiftAssignments.validFrom, last), or(isNull(shiftAssignments.validTo), gt(shiftAssignments.validTo, first)))), (a) => a.employeeId),
    Map.groupBy(await approvedLeave(app.db, ids, first, last), (l) => l.employeeId),
    new Map((await holidaysBetween(app.db, actor.organizationId, first, last)).map((holiday) => [holiday.date, holiday.name])),
  ];
  const done = await summaries(app, rows);
  const recorded = new Map(rows.map((row, i) => [`${row.employeeId} ${row.workDate}`, done[i]!]));

  return new Map(people.map((person) => {
    // Admins have no shifts, and nobody is expected once their account is closed.
    const expected = person.role.panel !== "admin" && person.status === "active";
    const mine = periods && (periods.get(person.id) ?? []);
    const days: DayEntry[] = [];
    for (let date = first; date <= last; date = addDays(date, 1)) {
      if (mine && !mine.some((p) => p.from <= date && (p.to === null || p.to > date))) continue;
      const day = recorded.get(`${person.id} ${date}`) ?? null;
      const entry = (kind: Kind, label: string | null = null) => days.push({ date, kind, label, day });
      if (day) { entry("WORKED"); continue; }
      if (!expected || date < person.joinedOn) continue;
      const [holiday, away, shift] = [free.get(date), leave.get(person.id)?.find((l) => l.startsOn <= date && l.endsOn >= date), shiftFor(everyShift, assignments.get(person.id) ?? [], person.id, date)];
      const slot = shift && slotOn(date, shift, actor.timeZone);
      if (holiday) entry("HOLIDAY", holiday);
      else if (!slot) entry("OFF");
      else if (away && !away.halfDay) entry("LEAVE", away.type);
      else if ((away?.halfDay ? halve(slot, away.halfDay) : slot).closesAt <= now) entry("ABSENT");
      else entry(date > today ? "UPCOMING" : "EXPECTED");
    }
    return [person.id, days] as const;
  }));
}

export function totalsOf(days: DayEntry[]) {
  const count = (kind: Kind) => days.filter((day) => day.kind === kind).length;
  const sum = (of: "approvedMinutes" | "foodCost") => days.reduce((total, { day }) => total + (day?.[of] ?? 0), 0);
  return { worked: count("WORKED"), absent: count("ABSENT"), leave: count("LEAVE"), waiting: days.filter(({ day }) => day?.approval === "PENDING" || day?.approval === "CLARIFICATION").length, approvedMinutes: sum("approvedMinutes"), foodCost: Math.round(sum("foodCost") * 100) / 100 };
}

export async function personMonth(app: FastifyInstance, actor: Actor, employeeId: string, month: string) {
  const now = app.now();
  await closeOverdueDays(app.db, actor.organizationId, now);
  const person = await getVisiblePerson(app.db, actor, employeeId, now);
  const first = `${month}-01`;
  const last = addDays(`${addDays(first, 31).slice(0, 7)}-01`, -1);
  const days = (await dayEntries(app, actor, [person], first, last, await visiblePeriods(app, actor, employeeId))).get(employeeId)!;
  return { days, totals: totalsOf(days) };
}
