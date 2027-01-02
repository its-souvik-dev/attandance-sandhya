import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { payoutBills } from "../src/database/schema.js";
import { codeOf, start } from "./harness.js";
import { workday, type Client } from "./workday.js";

let t: Awaited<ReturnType<typeof start>>;
let w: ReturnType<typeof workday>;
beforeAll(async () => { t = await start(); w = workday(t); });
afterAll(() => t.stop());

const PERIOD = "from=2026-12-01&to=2026-12-31";

/** An organization whose employee has finished Wednesday 30 December. */
async function finished() {
  w.setClock("09:30");
  const org = await t.organization();
  const admin = await w.team(org);
  const manager = await t.signedIn(org.manager.code);
  const employee = await w.ready(org);
  await w.workDay(employee);
  for (const c of [admin, manager]) await w.renew(c);
  const [day] = (await manager.get("/attendance/review")).json().items as { id: string; version: number }[];
  const approve = (c: Client = manager) => c.post(`/attendance/days/${day!.id}/approve`, { version: day!.version });
  return { org, admin, manager, employee, dayId: day!.id, approve };
}

describe("payout bills", () => {
  it("pays an approved day: work pay plus its food cost, for the employee to see", async () => {
    const { org, manager, employee, dayId, approve } = await finished();
    expect(codeOf(await manager.post("/payouts", { dayId, workPay: 600 }))).toBe("NOT_APPROVED");
    await approve();
    await manager.send("PUT", "/attendance/food", { date: "2026-12-30", amount: 80.1 });
    expect((await manager.get(`/attendance/records?${PERIOD}&approval=APPROVED&unbilled=true`)).json().items).toHaveLength(1);
    const made = await manager.post("/payouts", { dayId, workPay: 600.2, note: "Site wiring" });
    expect(made.statusCode).toBe(201);
    expect(made.json()).toMatchObject({ code: "PAY-00001", person: { employeeCode: org.employee.code }, workDate: "2026-12-30", minutes: 480, workPay: 600.2, foodCost: 80.1, total: 680.3, note: "Site wiring", cancelled: null });
    expect((await employee.get("/payouts/mine")).json()).toEqual({ items: [made.json()], total: 1 });
    expect((await employee.get(`/payouts/${made.json().id}`)).json()).toEqual(made.json());
    expect((await manager.get(`/payouts?${PERIOD}`)).json().totals).toEqual({ count: 1, cancelled: 0, amount: 680.3 });
    const [listed] = (await manager.get(`/attendance/records?${PERIOD}`)).json().items;
    expect(listed.bill).toEqual({ id: made.json().id, code: "PAY-00001", total: 680.3 });
    expect((await manager.get(`/attendance/records?${PERIOD}&unbilled=true`)).json().items).toEqual([]);
  });
  it("makes one bill per day, even at the same moment, and numbers them in order", async () => {
    const { admin, manager, dayId, approve } = await finished();
    await approve();
    const both = await Promise.all([admin.post("/payouts", { dayId, workPay: 500 }), manager.post("/payouts", { dayId, workPay: 500 })]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    const first = both.find((r) => r.statusCode === 201)!.json();
    const cancelled = await manager.post(`/payouts/${first.id}/cancel`, { reason: "Wrong amount" });
    expect(cancelled.json().cancelled).toMatchObject({ reason: "Wrong amount" });
    expect(codeOf(await manager.post(`/payouts/${first.id}/cancel`, { reason: "Again" }))).toBe("ALREADY_CANCELLED");
    expect((await manager.post("/payouts", { dayId, workPay: 550 })).json().code).toBe("PAY-00002");
    expect((await admin.get(`/payouts?${PERIOD}`)).json().totals).toEqual({ count: 2, cancelled: 1, amount: 550 });
    const actions = (await admin.get("/audit?group=payouts")).json().items;
    expect(actions.map((e: { action: string }) => e.action)).toEqual(["payout.created", "payout.cancelled", "payout.created"]);
    expect(actions[0]).toMatchObject({ workDate: "2026-12-30", details: { bill: "PAY-00002", total: 550 } });
  });
  it("keeps the day as it was billed until the bill is cancelled", async () => {
    const { admin, manager, dayId, approve } = await finished();
    await approve();
    const { id } = (await manager.post("/payouts", { dayId, workPay: 500 })).json();
    const food = () => manager.send("PUT", "/attendance/food", { date: "2026-12-30", amount: 90 });
    const correct = async () => {
      const day = (await admin.get(`/attendance/days/${dayId}`)).json();
      return admin.post(`/attendance/days/${dayId}/correct`, { version: day.version, note: "Late start", times: { ...day.recorded, MORNING_CHECK_IN: "2026-12-30T05:00:00.000Z" } });
    };
    expect([codeOf(await food()), codeOf(await correct())]).toEqual(["BILLED", "BILLED"]);
    await manager.post(`/payouts/${id}/cancel`, { reason: "Times were wrong" });
    expect([(await food()).json(), (await correct()).statusCode]).toEqual([{ days: 1, skipped: 0, billed: 0 }, 200]);
    expect((await manager.post("/payouts", { dayId, workPay: 500 })).json()).toMatchObject({ minutes: 450, foodCost: 90, total: 590 });
  });
  it("shows bills only to the person paid and the people above them", async () => {
    const { org, admin, manager, employee, dayId, approve } = await finished();
    await approve();
    const { id } = (await admin.post("/payouts", { dayId, workPay: 500 })).json();
    const colleague = await t.signedIn((await org.add("employee", `${org.employee.code}-B`)).code);
    const otherManager = await t.signedIn((await org.add("manager", `${org.manager.code}-B`)).code);
    const stranger = await t.signedIn((await t.organization()).admin.code);
    for (const c of [colleague, otherManager, stranger]) expect(codeOf(await c.get(`/payouts/${id}`))).toBe("NOT_FOUND");
    for (const c of [otherManager, stranger]) {
      expect((await c.get(`/payouts?${PERIOD}`)).json().items).toEqual([]);
      expect(codeOf(await c.post("/payouts", { dayId, workPay: 1 }))).toBe("NOT_FOUND");
      expect(codeOf(await c.post(`/payouts/${id}/cancel`, { reason: "No" }))).toBe("NOT_FOUND");
    }
    expect((await colleague.get("/payouts/mine")).json().items).toEqual([]);
    expect(await Promise.all([employee.get(`/payouts?${PERIOD}`), employee.post("/payouts", { dayId, workPay: 9 }), employee.post(`/payouts/${id}/cancel`, { reason: "No" })]).then((all) => all.map(codeOf))).toEqual(Array(3).fill("FORBIDDEN"));
    expect((await manager.get(`/payouts/${id}`)).statusCode).toBe(200);
    for (const workPay of [0, -5, 1.234, 100_001]) expect((await manager.post("/payouts", { dayId, workPay })).statusCode).toBe(400);
  });
  it("never lets a manager bill their own day, and an admin can", async () => {
    w.setClock("09:30");
    const org = await t.organization();
    const admin = await w.team(org);
    const manager = await w.ready(org, "manager");
    await w.workDay(manager);
    await w.renew(admin);
    const [day] = (await admin.get("/attendance/review")).json().items;
    await admin.post(`/attendance/days/${day.id}/approve`, { version: day.version });
    expect(codeOf(await manager.post("/payouts", { dayId: day.id, workPay: 900 }))).toBe("OWN_PAYOUT");
    const { id } = (await admin.post("/payouts", { dayId: day.id, workPay: 900 })).json();
    expect(codeOf(await manager.post(`/payouts/${id}/cancel`, { reason: "More please" }))).toBe("OWN_PAYOUT");
    expect((await manager.get("/payouts/mine")).json().total).toBe(1);
  });
  it("can't be edited or deleted in the database either", async () => {
    const { manager, dayId, approve } = await finished();
    await approve();
    const { id } = (await manager.post("/payouts", { dayId, workPay: 500 })).json();
    await expect(t.db.update(payoutBills).set({ workPay: 5000, total: 5000 }).where(eq(payoutBills.id, id))).rejects.toThrow();
    await expect(t.db.delete(payoutBills).where(eq(payoutBills.id, id))).rejects.toThrow();
    await expect(t.db.execute(sql`truncate payout_bills`)).rejects.toThrow();
  });
});
