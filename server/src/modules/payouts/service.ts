/** Payout bills: what one person is paid for one approved day. */
import { and, count, desc, eq, gte, ilike, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Executor } from "../../database/client.js";
import { attendanceDays, employeeProfiles, organizations, payoutBills, users } from "../../database/schema.js";
import { audit } from "../../shared/audit.js";
import { AppError, conflict, notFound } from "../../shared/errors.js";
import type { Actor } from "../../types.js";
import { othersInScope } from "../attendance/days.js";
import { requirePeriod } from "../attendance/records.js";
import { billCode } from "./live.js";

const scopeOf = (db: Executor, actor: Actor) => othersInScope(db, actor, sql`${payoutBills.workDate}`);

function bills(db: Executor, actor: Actor, ...where: (SQL | undefined)[]) {
  const [creator, canceller] = [alias(employeeProfiles, "creator"), alias(employeeProfiles, "canceller")];
  return db.select({ bill: payoutBills, company: organizations.name, employeeCode: users.employeeCode, creator: creator.fullName, canceller: canceller.fullName }).from(payoutBills)
    .innerJoin(organizations, eq(organizations.id, payoutBills.organizationId))
    .innerJoin(employeeProfiles, eq(employeeProfiles.id, payoutBills.employeeId)).innerJoin(users, eq(users.id, employeeProfiles.userId))
    .innerJoin(creator, eq(creator.userId, payoutBills.createdBy)).leftJoin(canceller, eq(canceller.userId, payoutBills.cancelledBy))
    .where(and(eq(payoutBills.organizationId, actor.organizationId), ...where));
}

const present = ({ bill, company, employeeCode, creator, canceller }: Awaited<ReturnType<typeof bills>>[number]) => ({
  id: bill.id, code: billCode(bill.number), company, person: { id: bill.employeeId, fullName: bill.fullName, jobTitle: bill.jobTitle, employeeCode },
  dayId: bill.dayId, workDate: bill.workDate, minutes: bill.minutes, workPay: bill.workPay, foodCost: bill.foodCost, total: bill.total, note: bill.note,
  createdAt: bill.createdAt.toISOString(), createdBy: creator,
  cancelled: bill.cancelledAt && { at: bill.cancelledAt.toISOString(), by: canceller!, reason: bill.cancelReason! },
});

/** For the person it pays, or someone who may look at that day. */
export async function getBill(db: Executor, actor: Actor, id: string) {
  const [row] = await bills(db, actor, eq(payoutBills.id, id), or(eq(payoutBills.employeeId, actor.employeeId), actor.permissions.has("payouts.manage") ? scopeOf(db, actor) : undefined));
  if (!row) throw notFound("Bill");
  return present(row);
}

const newestFirst = [desc(payoutBills.workDate), desc(payoutBills.number)] as const;

export async function myBills(app: FastifyInstance, actor: Actor, offset: number, limit: number) {
  const mine = eq(payoutBills.employeeId, actor.employeeId);
  const rows = await bills(app.db, actor, mine).orderBy(...newestFirst).limit(limit).offset(offset);
  const [totals] = await app.db.select({ count: count() }).from(payoutBills).where(mine);
  return { items: rows.map(present), total: totals!.count };
}

export async function listBills(app: FastifyInstance, actor: Actor, { from, to, search, offset, limit }: { from: string; to: string; search?: string; offset: number; limit: number }) {
  requirePeriod(from, to);
  const term = search ? `%${search.replace(/[\\%_]/g, "\\$&")}%` : null;
  const where = and(
    scopeOf(app.db, actor), gte(payoutBills.workDate, from), lte(payoutBills.workDate, to),
    term ? or(ilike(payoutBills.fullName, term), ilike(users.employeeCode, term)) : undefined,
  );
  const rows = await bills(app.db, actor, where).orderBy(...newestFirst).limit(limit).offset(offset);
  const [totals] = await app.db.select({
    count: count(), cancelled: sql<number>`(count(${payoutBills.cancelledAt}))::int`, amount: sql<number>`coalesce(sum(${payoutBills.total}) filter (where ${payoutBills.cancelledAt} is null), 0)::float8`,
  }).from(payoutBills).innerJoin(employeeProfiles, eq(employeeProfiles.id, payoutBills.employeeId)).innerJoin(users, eq(users.id, employeeProfiles.userId))
    .where(and(eq(payoutBills.organizationId, actor.organizationId), where));
  return { items: rows.map(present), totals: totals! };
}

export async function createBill(app: FastifyInstance, request: FastifyRequest, actor: Actor, { dayId, workPay, note }: { dayId: string; workPay: number; note?: string | null }) {
  return app.db.transaction(async (tx) => {
    const [row] = await tx.select({ day: attendanceDays, fullName: employeeProfiles.fullName, jobTitle: employeeProfiles.jobTitle }).from(attendanceDays).innerJoin(employeeProfiles, eq(employeeProfiles.id, attendanceDays.employeeId))
      .where(and(eq(attendanceDays.id, dayId), eq(attendanceDays.organizationId, actor.organizationId), or(eq(attendanceDays.employeeId, actor.employeeId), othersInScope(tx, actor, sql`${attendanceDays.workDate}`))))
      .for("update", { of: attendanceDays });
    if (!row) throw notFound("Day");
    const { day } = row;
    if (day.employeeId === actor.employeeId) throw new AppError(403, "OWN_PAYOUT", "Someone else has to create your own payout bill.");
    if (day.approval !== "APPROVED") throw conflict("NOT_APPROVED", "Approve this day first. A payout bill is made from its approved hours.");
    const [existing] = await tx.select({ number: payoutBills.number }).from(payoutBills).where(and(eq(payoutBills.dayId, dayId), isNull(payoutBills.cancelledAt)));
    if (existing) throw conflict("ALREADY_BILLED", `This day already has the bill ${billCode(existing.number)}.`);
    // One bill at a time takes the next number in a company.
    await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, actor.organizationId)).for("no key update");
    const [last] = await tx.select({ number: sql<number>`coalesce(max(${payoutBills.number}), 0)` }).from(payoutBills).where(eq(payoutBills.organizationId, actor.organizationId));
    const number = last!.number + 1;
    const total = Math.round((workPay + (day.foodCost ?? 0)) * 100) / 100;
    const [bill] = await tx.insert(payoutBills).values({
      organizationId: actor.organizationId, number, dayId, employeeId: day.employeeId, fullName: row.fullName, jobTitle: row.jobTitle, workDate: day.workDate, minutes: day.approvedMinutes!,
      workPay, foodCost: day.foodCost, total, note: note || null, createdBy: actor.userId, createdAt: app.now(),
    }).returning({ id: payoutBills.id });
    await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: "payout.created", targetType: "attendance_day", targetId: dayId, details: { bill: billCode(number), total } });
    return getBill(tx, actor, bill!.id);
  });
}

export async function cancelBill(app: FastifyInstance, request: FastifyRequest, actor: Actor, id: string, reason: string) {
  return app.db.transaction(async (tx) => {
    const { dayId, code, total, person } = await getBill(tx, actor, id);
    if (person.id === actor.employeeId) throw new AppError(403, "OWN_PAYOUT", "Someone else has to cancel your own payout bill.");
    const [done] = await tx.update(payoutBills).set({ cancelledBy: actor.userId, cancelledAt: app.now(), cancelReason: reason }).where(and(eq(payoutBills.id, id), isNull(payoutBills.cancelledAt))).returning({ id: payoutBills.id });
    if (!done) throw conflict("ALREADY_CANCELLED", "This bill is already cancelled.");
    await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: "payout.cancelled", targetType: "attendance_day", targetId: dayId, details: { bill: code, total } });
    return getBill(tx, actor, id);
  });
}
