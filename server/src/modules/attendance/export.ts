/** Attendance as an Excel file: everyone in scope, or one person's report. */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { employeeProfiles, organizations, roles, teamMemberships, teams, userRoles, users } from "../../database/schema.js";
import { audit } from "../../shared/audit.js";
import { dateIn } from "../../shared/dates.js";
import { invalid } from "../../shared/errors.js";
import { dateCell, hoursCell, workbook, type Cell } from "../../shared/xlsx.js";
import type { Actor } from "../../types.js";
import { getVisiblePerson } from "../employees/service.js";
import { closeOverdueDays } from "./days.js";
import { dayEntries, requirePeriod, totalsOf, visiblePeriods, type DayEntry } from "./records.js";
import { EVENT_ORDER } from "./rules.js";

/** People times dates. More than this would hold up the server for everyone else. */
const MAX_LINES = 60_000;
type Query = { from: string; to: string; panel?: "manager" | "employee"; employeeId?: string };

const STATUS = { NOT_READY: "In progress", PENDING: "Waiting for review", CLARIFICATION: "Waiting for a reply", APPROVED: "Approved", REJECTED: "Rejected" };
const KIND = { WORKED: "", ABSENT: "Absent", LEAVE: "On leave", HOLIDAY: "Holiday", OFF: "Day off", EXPECTED: "Not started yet", UPCOMING: "" };
const statusOf = ({ kind, label, day }: DayEntry) => (day ? STATUS[day.approval] : label ? `${KIND[kind]}, ${label}` : KIND[kind]);
const weekday = (date: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(Date.parse(date));
const longDate = (date: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(Date.parse(date));
const money = (value: number): Cell => ({ value, as: "money" });
const heads = (names: string[]): Cell[] => names.map((value) => ({ value, as: "head" }));

/** The wall-clock time in the company's zone, as the part of a day Excel understands. */
function clock(timeZone: string) {
  const format = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return (at: string | undefined): Cell => {
    if (!at) return null;
    const [hours, minutes] = format.format(Date.parse(at)).split(":").map(Number);
    return { value: (hours! * 60 + minutes!) / 1440, as: "time" };
  };
}

const DAY_HEADS = ["Date", "Day", "Status", "In", "Lunch out", "Lunch in", "Out", "Lunch", "Worked hours", "Approved hours", "Food cost (INR)", "Notes"];
const DAY_WIDTHS = [13, 7, 24, 11, 11, 11, 11, 9, 14, 15, 16, 40];
const dayCells = (entry: DayEntry, time: ReturnType<typeof clock>): Cell[] => {
  const { date, day } = entry;
  const start: Cell[] = [dateCell(date), weekday(date), statusOf(entry)];
  if (!day) return start;
  return [
    ...start, ...EVENT_ORDER.map((type) => time(day.effective[type])), day.halfDay ? "Half day" : hoursCell(day.lunchMinutes), hoursCell(day.workedMinutes),
    day.approvedMinutes === null ? null : hoursCell(day.approvedMinutes), day.foodCost === null ? null : money(day.foodCost), day.flags.join(", ") || null,
  ];
};

const columns = {
  id: employeeProfiles.id, fullName: employeeProfiles.fullName, jobTitle: employeeProfiles.jobTitle, joinedOn: employeeProfiles.joinedOn, employeeCode: users.employeeCode, status: users.status,
  role: { name: roles.name, panel: roles.panel }, team: { name: teams.name },
};

export async function exportAttendance(app: FastifyInstance, request: FastifyRequest, actor: Actor, { from, to, panel, employeeId }: Query) {
  requirePeriod(from, to);
  const now = app.now();
  const today = dateIn(actor.timeZone, now);
  if (from > today) throw invalid("PERIOD_IN_FUTURE", "Choose dates up to today.");
  const last = to > today ? today : to;
  await closeOverdueDays(app.db, actor.organizationId, now);
  if (employeeId) await getVisiblePerson(app.db, actor, employeeId, now);

  const periods = await visiblePeriods(app, actor, employeeId);
  const people = periods?.size === 0 ? [] : await app.db.select(columns).from(employeeProfiles)
    .innerJoin(users, eq(users.id, employeeProfiles.userId)).innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId))
    .leftJoin(teamMemberships, and(eq(teamMemberships.employeeId, employeeProfiles.id), eq(teamMemberships.kind, "member"), isNull(teamMemberships.validTo))).leftJoin(teams, eq(teams.id, teamMemberships.teamId))
    .where(and(
      eq(employeeProfiles.organizationId, actor.organizationId), panel && eq(roles.panel, panel), employeeId ? eq(employeeProfiles.id, employeeId) : undefined, periods ? inArray(employeeProfiles.id, [...periods.keys()]) : undefined,
    )).orderBy(asc(employeeProfiles.fullName), asc(employeeProfiles.id));
  const dates = (Date.parse(last) - Date.parse(from)) / 86_400_000 + 1;
  if (people.length * dates > MAX_LINES) throw invalid("EXPORT_TOO_LARGE", "That is too much for one file. Choose a shorter period.");

  const entries = await dayEntries(app, actor, people, from, last, periods);
  const time = clock(actor.timeZone);
  const period = `${longDate(from)} to ${longDate(last)}`;
  await audit(app.db, request, {
    organizationId: actor.organizationId, actorUserId: actor.userId, action: "attendance.exported", ...(employeeId && { targetType: "employee", targetId: employeeId }), details: { from, to: last, ...(panel && { panel }) },
  });

  const [company] = await app.db.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, actor.organizationId));
  const title = `${company!.name} attendance report`;
  const [person] = people;
  if (employeeId && person) {
    const days = entries.get(person.id)!;
    const totals = totalsOf(days);
    const facts: [string, Cell][] = [
      ["Name", person.fullName], ["Employee ID", person.employeeCode], ["Role", person.role.name], ["Job title", person.jobTitle], ["Team", person.team?.name ?? "None"], ["Period", period],
      ["Days worked", totals.worked], ["Days absent", totals.absent], ["Days on leave", totals.leave], ["Days to review", totals.waiting], ["Approved hours", hoursCell(totals.approvedMinutes)], ["Food cost (INR)", money(totals.foodCost)],
    ];
    // Labels take two columns of the table below, so they are never cut off.
    const top: Cell[][] = [[{ value: title, as: "title" }], ...facts.map(([label, value]): Cell[] => [label, null, value]), []];
    return {
      name: `attendance-${person.employeeCode}-${from}-to-${last}.xlsx`,
      file: await workbook([{ name: "Attendance", widths: DAY_WIDTHS, head: top.length + 1, rows: [...top, heads(DAY_HEADS), ...days.map((entry) => dayCells(entry, time))] }]),
    };
  }

  // People with nothing in this period, such as former employees, would only be empty lines.
  const shown = people.filter(({ id }) => entries.get(id)!.length > 0);
  const top: Cell[][] = [[{ value: title, as: "title" }], [period], []];
  const who = (p: (typeof people)[number]): Cell[] => [p.employeeCode, p.fullName, p.role.name];
  return {
    name: `attendance-${panel ? `${panel}s-` : ""}${from}-to-${last}.xlsx`,
    file: await workbook([
      {
        name: "Summary", widths: [14, 26, 12, 22, 18, 13, 13, 14, 15, 15, 16], head: 4,
        rows: [...top, heads(["Employee ID", "Name", "Role", "Job title", "Team", "Days worked", "Days absent", "Days on leave", "Days to review", "Approved hours", "Food cost (INR)"]), ...shown.map((p) => {
          const t = totalsOf(entries.get(p.id)!);
          return [...who(p), p.jobTitle, p.team?.name ?? null, t.worked, t.absent, t.leave, t.waiting, hoursCell(t.approvedMinutes), money(t.foodCost)];
        })],
      },
      {
        name: "Days", widths: [14, 26, 12, ...DAY_WIDTHS], head: 4,
        rows: [...top, heads(["Employee ID", "Name", "Role", ...DAY_HEADS]), ...shown.flatMap((p) => entries.get(p.id)!.filter(({ kind }) => kind !== "OFF" && kind !== "HOLIDAY").map((entry) => [...who(p), ...dayCells(entry, time)]))],
      },
    ]),
  };
}

