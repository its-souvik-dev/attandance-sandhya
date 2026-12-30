/** Reading attendance: which shift applies now, and what a stored day looks like from outside. */
import { and, asc, eq, exists, gt, gte, inArray, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Executor } from "../../database/client.js";
import { attendanceDays, attendanceEvents, attendanceReviews, employeeProfiles, shiftAssignments, shifts, teamMemberships } from "../../database/schema.js";
import { dateIn } from "../../shared/dates.js";
import type { Actor } from "../../types.js";
import { approvedLeave, holidaysBetween, type Away } from "../leave/calendar.js";
import { addDays, flagsFor, halve, lunchMinutes, slotOn, workedMinutes, type Slot, type Times } from "./rules.js";

export type DayRow = typeof attendanceDays.$inferSelect;

/** Whose attendance this person may look at besides their own: everyone's, or that of their teams on that date. */
export function othersInScope(db: Executor, actor: Actor, workDate: SQL | string) {
  if (actor.permissions.has("attendance.read.all")) return ne(employeeProfiles.id, actor.employeeId);
  if (!actor.permissions.has("attendance.read.team")) return sql`false`;
  return onMyTeams(db, actor, workDate);
}

/** People who are, on that date, on a team this person manages now. Never the manager themselves. */
export function onMyTeams(db: Executor, actor: Actor, workDate: SQL | string) {
  const member = alias(teamMemberships, "scope_member");
  const leader = alias(teamMemberships, "scope_leader");
  return and(ne(employeeProfiles.id, actor.employeeId), exists(
    db.select({ one: sql`1` }).from(member)
      .innerJoin(leader, and(eq(leader.teamId, member.teamId), eq(leader.kind, "manager"), isNull(leader.validTo), eq(leader.employeeId, actor.employeeId)))
      .where(and(eq(member.employeeId, employeeProfiles.id), eq(member.kind, "member"), lte(member.validFrom, sql`${workDate}`), or(isNull(member.validTo), gt(member.validTo, sql`${workDate}`)))),
  ));
}

/** Days left unfinished at the cut-off go to review as they are. Runs before every read that depends on it, so it needs no timer. */
export async function closeOverdueDays(db: Executor, organizationId: string, now: Date) {
  await db.update(attendanceDays).set({ progress: "INCOMPLETE", approval: "PENDING", version: sql`${attendanceDays.version} + 1` })
    .where(and(eq(attendanceDays.organizationId, organizationId), eq(attendanceDays.approval, "NOT_READY"), lte(attendanceDays.closesAt, now)));
}

export async function eventsOf(db: Executor, dayIds: string[]) {
  const rows = dayIds.length === 0 ? [] : await db.select({ dayId: attendanceEvents.dayId, type: attendanceEvents.eventType, at: attendanceEvents.occurredAt })
    .from(attendanceEvents).where(inArray(attendanceEvents.dayId, dayIds)).orderBy(asc(attendanceEvents.occurredAt));
  const byDay = new Map<string, Times>(dayIds.map((id) => [id, {}]));
  for (const row of rows) byDay.get(row.dayId)![row.type] = row.at.toISOString();
  return byDay;
}

/** What the person wrote that no reviewer has acted on yet. Such a day always needs a look, however normal its times are. */
export async function unreadOf(db: Executor, dayIds: string[]) {
  const rows = dayIds.length === 0 ? [] : await db.select({ dayId: attendanceReviews.dayId, kind: attendanceReviews.kind })
    .from(attendanceReviews).where(inArray(attendanceReviews.dayId, dayIds)).orderBy(asc(attendanceReviews.revision));
  const byDay = new Map<string, string[]>(dayIds.map((id) => [id, []]));
  for (const [id, said] of Map.groupBy(rows, (row) => row.dayId)) {
    const kinds = said.map((row) => row.kind);
    if (kinds.lastIndexOf("CORRECTION_REQUESTED") > kinds.lastIndexOf("CORRECTED")) byDay.get(id)!.push("Asked for a correction");
    if (kinds.at(-1) === "REPLIED") byDay.get(id)!.push("Replied to a question");
  }
  return byDay;
}

/** Everything besides the times that makes a day need a look: unread messages, and work on a day that was meant to be free. */
export async function noticesOf(db: Executor, days: DayRow[]) {
  const notices = await unreadOf(db, days.map((day) => day.id));
  if (days.length === 0) return notices;
  const dates = days.map((day) => day.workDate).sort();
  const [first, last] = [dates[0]!, dates.at(-1)!];
  const [leave, free] = [await approvedLeave(db, [...new Set(days.map((day) => day.employeeId))], first, last), await holidaysBetween(db, days[0]!.organizationId, first, last)];
  for (const day of days) {
    const away = leave.find((l) => l.employeeId === day.employeeId && l.startsOn <= day.workDate && l.endsOn >= day.workDate);
    if (away && (!away.halfDay || away.halfDay !== day.halfDay)) notices.get(day.id)!.push(away.halfDay ? "Half-day leave, not taken as planned" : "On approved leave");
    if (free.some((holiday) => holiday.date === day.workDate)) notices.get(day.id)!.push("Holiday");
  }
  return notices;
}

export function summarize(day: DayRow, recorded: Times, notices: string[] = []) {
  const effective = day.correctedTimes ?? recorded;
  return {
    id: day.id, workDate: day.workDate, shift: { name: day.shiftName, start: day.shiftStartsAt.toISOString(), end: day.shiftEndsAt.toISOString() },
    halfDay: day.halfDay, recorded, effective, progress: day.progress, approval: day.approval, workedMinutes: workedMinutes(effective), lunchMinutes: lunchMinutes(effective),
    approvedMinutes: day.approvedMinutes, foodCost: day.foodCost, flags: day.approval === "NOT_READY" ? [] : [...(day.approval === "PENDING" || day.approval === "CLARIFICATION" ? notices : []), ...flagsFor(day, effective)], version: day.version,
  };
}

type Assignment = typeof shiftAssignments.$inferSelect;
type ShiftRow = typeof shifts.$inferSelect;
/** The shift someone follows on a date: their own, or the default. */
export function shiftFor(everyShift: ShiftRow[], assignments: Assignment[], employeeId: string, date: string) {
  const own = assignments.find((a) => a.employeeId === employeeId && a.validFrom <= date && (a.validTo === null || a.validTo > date));
  return everyShift.find((shift) => (own ? shift.id === own.shiftId : shift.isDefault));
}

export type Current = { slot: Slot; day: DayRow | null };

/**
 * The working day each person is in now, or else the one on today's date. An unfinished day wins
 * until it closes, so a night shift stays on the date it started. Until work starts the day follows
 * the current plan: its shift, holidays and approved leave. `away` says why today is free.
 */
export async function currentDays(db: Executor, organizationId: string, timeZone: string, employeeIds: string[], now: Date) {
  const result = new Map<string, { current: Current | null; away: Away | null }>();
  if (employeeIds.length === 0) return result;
  const today = dateIn(timeZone, now);
  const dates = [addDays(today, -1), today, addDays(today, 1)];
  const [first, last] = [dates[0]!, dates[2]!];
  const [everyShift, assignments, days] = [
    await db.select().from(shifts).where(eq(shifts.organizationId, organizationId)),
    await db.select().from(shiftAssignments).where(and(inArray(shiftAssignments.employeeId, employeeIds), lte(shiftAssignments.validFrom, last), or(isNull(shiftAssignments.validTo), gt(shiftAssignments.validTo, first)))),
    await db.select().from(attendanceDays).where(and(inArray(attendanceDays.employeeId, employeeIds), gte(attendanceDays.workDate, first), lte(attendanceDays.workDate, last))),
  ];
  const [leave, free] = [await approvedLeave(db, employeeIds, first, last), await holidaysBetween(db, organizationId, first, last)];
  const leaveOn = (employeeId: string, date: string) => leave.find((l) => l.employeeId === employeeId && l.startsOn <= date && l.endsOn >= date);
  const holidayOn = (date: string) => free.find((holiday) => holiday.date === date);
  for (const employeeId of employeeIds) {
    const options = dates.flatMap((date): Current[] => {
      const day = days.find((d) => d.employeeId === employeeId && d.workDate === date);
      if (day && day.progress !== "NOT_STARTED") return [{ slot: day, day }];
      const away = leaveOn(employeeId, date);
      if (holidayOn(date) || (away && !away.halfDay)) return [];
      const shift = shiftFor(everyShift, assignments, employeeId, date);
      const slot = shift && slotOn(date, shift, timeZone);
      return slot ? [{ slot: away?.halfDay ? halve(slot, away.halfDay) : slot, day: day ?? null }] : [];
    });
    const open = options.filter(({ slot }) => slot.opensAt <= now && now < slot.closesAt);
    const started = open.find(({ day }) => day && day.progress !== "NOT_STARTED" && day.progress !== "COMPLETED");
    const [holiday, away] = [holidayOn(today), leaveOn(employeeId, today)];
    result.set(employeeId, {
      current: started ?? open.at(-1) ?? options.find(({ slot }) => slot.workDate === today) ?? null,
      away: holiday ? { kind: "HOLIDAY", name: holiday.name } : away && !away.halfDay ? { kind: "LEAVE", name: away.type } : null,
    });
  }
  return result;
}

export const presentSlot = (slot: Slot) => ({
  workDate: slot.workDate, name: slot.shiftName, start: slot.shiftStartsAt.toISOString(), end: slot.shiftEndsAt.toISOString(),
  opensAt: slot.opensAt.toISOString(), closesAt: slot.closesAt.toISOString(),
  halfDay: slot.halfDay, lateGraceMinutes: slot.lateGraceMinutes, plannedLunchMinutes: slot.plannedLunchMinutes,
});

