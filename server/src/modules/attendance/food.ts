/** Food cost is given to a day only when someone decides it needs one. Nothing is added by itself. */
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { attendanceDays, employeeProfiles } from "../../database/schema.js";
import { audit } from "../../shared/audit.js";
import { conflict } from "../../shared/errors.js";
import type { Actor } from "../../types.js";
import { liveBills } from "../payouts/live.js";
import { othersInScope } from "./days.js";

/**
 * Sets one amount for the chosen people, or everyone in scope, who recorded attendance on a date. Zero takes it away.
 * A day with a payout bill keeps its amount, because the bill was made from it.
 */
export async function setFood(app: FastifyInstance, request: FastifyRequest, actor: Actor, { date, employeeIds, amount }: { date: string; employeeIds?: string[]; amount: number }) {
  const chosen = employeeIds && [...new Set(employeeIds)];
  const foodCost = amount === 0 ? null : amount;
  return app.db.transaction(async (tx) => {
    const days = await tx.select({ id: attendanceDays.id, from: attendanceDays.foodCost }).from(attendanceDays).innerJoin(employeeProfiles, eq(employeeProfiles.id, attendanceDays.employeeId))
      .where(and(
        eq(attendanceDays.organizationId, actor.organizationId), eq(attendanceDays.workDate, date), ne(attendanceDays.progress, "NOT_STARTED"),
        othersInScope(tx, actor, sql`${attendanceDays.workDate}`), chosen && inArray(attendanceDays.employeeId, chosen),
      )).orderBy(asc(attendanceDays.id)).for("update", { of: attendanceDays });
    if (days.length === 0) throw conflict("NOBODY_WORKED", chosen?.length === 1 ? "There is no attendance on this date, so food cost can't be added." : "Nobody here has attendance on this date, so food cost can't be added.");
    const wanted = days.filter((day) => day.from !== foodCost);
    const bills = await liveBills(tx, wanted.map((day) => day.id));
    const changed = wanted.filter((day) => !bills.has(day.id));
    if (bills.size > 0 && changed.length === 0) throw conflict("BILLED", bills.size === 1 ? `The bill ${[...bills.values()][0]!.code} is already made for this day. Cancel it first to change the food cost.` : "These days already have payout bills. Cancel those first to change the food cost.");
    if (changed.length > 0) await tx.update(attendanceDays).set({ foodCost }).where(inArray(attendanceDays.id, changed.map((day) => day.id)));
    for (const { id, from } of changed) {
      await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: "attendance.food_changed", targetType: "attendance_day", targetId: id, details: { changes: { "Food cost": { from, to: foodCost } } } });
    }
    return { days: days.length - bills.size, skipped: chosen ? chosen.length - days.length : 0, billed: bills.size };
  });
}
