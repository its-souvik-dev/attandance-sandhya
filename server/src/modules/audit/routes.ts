import { and, desc, eq, gte, ilike, like, lt, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { attendanceDays, attendanceEvents, auditLogs, employeeProfiles, leaveRequests, leaveTypes, shifts, teams, users } from "../../database/schema.js";
import { actorOf } from "../../plugins/access.js";
import { errors, inputDate } from "../../shared/fields.js";
import { addDays, instantOf } from "../attendance/rules.js";

const GROUPS = { signin: ["auth."], people: ["employee."], attendance: ["attendance."], payouts: ["payout."], leave: ["leave.", "leave_type.", "holiday."], settings: ["company.", "team.", "shift.", "food."] } as const;
const Person = z.object({ id: z.uuid(), fullName: z.string(), employeeCode: z.string() });
type Nullable<T> = { [K in keyof T]: T[K] | null } | null;
/** A left join that found nobody comes back as nulls. */
const found = (row: Nullable<z.infer<typeof Person>>) => (row?.id ? (row as z.infer<typeof Person>) : null);
const Entry = z.object({
  id: z.uuid(), at: z.iso.datetime(), action: z.string(), actor: Person.nullable(),
  /** Whose record it was about, when it was about a person. */
  person: Person.nullable(), subject: z.string().nullable(), workDate: z.iso.date().nullable(), details: z.record(z.string(), z.unknown()), ip: z.string().nullable(),
});

export const auditRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/", {
    config: { access: "audit.read" },
    schema: {
      tags: ["audit"], response: { 200: z.object({ items: z.array(Entry), nextBefore: z.uuid().nullable() }), ...errors },
      querystring: z.object({
        group: z.enum(["signin", "people", "attendance", "payouts", "leave", "settings"]).optional(), search: z.string().trim().max(100).optional(),
        from: inputDate.optional(), to: inputDate.optional(), before: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(50),
      }),
    },
  }, async (request) => {
    const { organizationId, timeZone } = actorOf(request);
    const { group, search, from, to, before, limit } = request.query;
    const [who, whoUser, whom, whomUser] = [alias(employeeProfiles, "who"), alias(users, "who_user"), alias(employeeProfiles, "whom"), alias(users, "whom_user")];
    const targets = (type: string) => eq(auditLogs.targetType, type);
    const term = search ? `%${search.replace(/[\\%_]/g, "\\$&")}%` : null;
    // Ids are time-ordered, so they page the log without skipping entries made in the same instant.
    const rows = await app.db.select({
      id: auditLogs.id, at: auditLogs.createdAt, action: auditLogs.action, details: auditLogs.details, ip: auditLogs.ip,
      actor: { id: who.id, fullName: who.fullName, employeeCode: whoUser.employeeCode }, person: { id: whom.id, fullName: whom.fullName, employeeCode: whomUser.employeeCode },
      subject: sql<string | null>`coalesce(${teams.name}, ${shifts.name}, ${leaveTypes.name}, ${auditLogs.details}->>'name')`,
      workDate: sql<string | null>`coalesce(${attendanceDays.workDate}, ${leaveRequests.startsOn}, case when ${auditLogs.targetType} = 'holiday' then (${auditLogs.details}->>'date')::date end)::text`,
    }).from(auditLogs)
      .leftJoin(whoUser, eq(whoUser.id, auditLogs.actorUserId)).leftJoin(who, eq(who.userId, auditLogs.actorUserId))
      .leftJoin(attendanceEvents, and(targets("attendance_event"), eq(attendanceEvents.id, auditLogs.targetId)))
      .leftJoin(attendanceDays, or(eq(attendanceDays.id, attendanceEvents.dayId), and(targets("attendance_day"), eq(attendanceDays.id, auditLogs.targetId))))
      .leftJoin(leaveRequests, and(targets("leave_request"), eq(leaveRequests.id, auditLogs.targetId)))
      .leftJoin(teams, and(targets("team"), eq(teams.id, auditLogs.targetId)))
      .leftJoin(shifts, and(targets("shift"), eq(shifts.id, auditLogs.targetId)))
      .leftJoin(leaveTypes, and(targets("leave_type"), eq(leaveTypes.id, auditLogs.targetId)))
      .leftJoin(whom, or(
        and(targets("employee"), eq(whom.id, auditLogs.targetId)), and(targets("user"), eq(whom.userId, auditLogs.targetId)), eq(whom.id, attendanceDays.employeeId), eq(whom.id, leaveRequests.employeeId),
      ))
      .leftJoin(whomUser, eq(whomUser.id, whom.userId))
      .where(and(
        eq(auditLogs.organizationId, organizationId), before ? lt(auditLogs.id, before) : undefined,
        from ? gte(auditLogs.createdAt, instantOf(from, "00:00", timeZone)) : undefined, to ? lt(auditLogs.createdAt, instantOf(addDays(to, 1), "00:00", timeZone)) : undefined,
        group ? or(...GROUPS[group].map((prefix) => like(auditLogs.action, `${prefix.replaceAll("_", "\\_")}%`))) : undefined,
        term ? or(ilike(who.fullName, term), ilike(whoUser.employeeCode, term), ilike(whom.fullName, term), ilike(whomUser.employeeCode, term)) : undefined,
      )).orderBy(desc(auditLogs.id)).limit(limit + 1);
    const items = rows.slice(0, limit).map((row) => ({ ...row, at: row.at.toISOString(), details: row.details as Record<string, unknown>, actor: found(row.actor), person: found(row.person) }));
    return { items, nextBefore: rows.length > limit ? items.at(-1)!.id : null };
  });
};
