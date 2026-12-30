/** When people are away. Attendance reads this to know whether someone is expected. */
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import type { Executor } from "../../database/client.js";
import { holidays, leaveRequests, leaveTypes } from "../../database/schema.js";

export type Away = { kind: "HOLIDAY" | "LEAVE"; name: string };

export const approvedLeave = async (db: Executor, employeeIds: string[], from: string, to: string) => employeeIds.length === 0 ? [] : db.select({
  employeeId: leaveRequests.employeeId, startsOn: leaveRequests.startsOn, endsOn: leaveRequests.endsOn, halfDay: leaveRequests.halfDay, type: leaveTypes.name,
}).from(leaveRequests).innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.typeId))
  .where(and(inArray(leaveRequests.employeeId, employeeIds), eq(leaveRequests.status, "APPROVED"), lte(leaveRequests.startsOn, to), gte(leaveRequests.endsOn, from)));

export const holidaysBetween = (db: Executor, organizationId: string, from: string, to: string) => db.select({ id: holidays.id, date: holidays.date, name: holidays.name })
  .from(holidays).where(and(eq(holidays.organizationId, organizationId), gte(holidays.date, from), lte(holidays.date, to))).orderBy(holidays.date);
