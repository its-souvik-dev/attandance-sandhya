import { and, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import type { Executor } from "../../database/client.js";
import { attendanceDays, payoutBills } from "../../database/schema.js";

/** PAY-00042, as people say and print it. */
export const billCode = (number: number) => `PAY-${String(number).padStart(5, "0")}`;

/** The bill that counts for each day, if it has one. Cancelled bills don't count. */
export async function liveBills(db: Executor, dayIds: string[]) {
  const rows = dayIds.length === 0 ? [] : await db.select({ dayId: payoutBills.dayId, id: payoutBills.id, number: payoutBills.number, total: payoutBills.total }).from(payoutBills)
    .where(and(inArray(payoutBills.dayId, dayIds), isNull(payoutBills.cancelledAt)));
  return new Map(rows.map(({ dayId, id, number, total }) => [dayId, { id, code: billCode(number), total }]));
}

/** Days with no bill that counts. */
export const withoutBill = (db: Executor) =>
  notExists(db.select({ one: sql`1` }).from(payoutBills).where(and(eq(payoutBills.dayId, attendanceDays.id), isNull(payoutBills.cancelledAt))));
