import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { attendanceDays, leaveRequests } from "../src/database/schema.js";
import { codeOf, start } from "./harness.js";
import { workday, type Client, type Org } from "./workday.js";

let t: Awaited<ReturnType<typeof start>>;
let w: ReturnType<typeof workday>;
beforeAll(async () => { t = await start(); w = workday(t); });
afterAll(() => t.stop());
beforeEach(() => w.setClock("10:00"));

const typeId = async (c: Client, name = "Casual leave") => (await c.get("/leave/balances")).json().items.find((b: { type: { name: string } }) => b.type.name === name).type.id as string;
/** Wednesday 30 December 2026 is "today". */
async function ask(c: Client, startsOn: string, endsOn = startsOn, more: { halfDay?: "FIRST" | "SECOND"; type?: string } = {}) {
  return c.post("/leave/requests", { typeId: await typeId(c, more.type), startsOn, endsOn, halfDay: more.halfDay ?? null, note: null });
}
const approve = async (org: Org, id: string, version = 0) => (await t.signedIn(org.admin.code)).post(`/leave/requests/${id}/approve`, { version });
async function granted(org: Org, c: Client, ...args: [string, string?, { halfDay?: "FIRST" | "SECOND" }?]) {
  const request = (await ask(c, ...args)).json();
  expect((await approve(org, request.id)).statusCode).toBe(200);
  return request.id as string;
}
const casual = async (c: Client, year = 2027) => (await c.get(`/leave/balances?year=${year}`)).json().items.find((b: { type: { name: string } }) => b.type.name === "Casual leave");

describe("requesting leave", () => {
  it("counts shift days only, and gives holidays back whenever they are added", async () => {
    const org = await t.organization();
    const c = await t.signedIn(org.employee.code);
    const admin = await t.signedIn(org.admin.code);
    // Friday to Tuesday, over a Sunday off.
    expect((await c.get("/leave/measure?startsOn=2027-01-08&endsOn=2027-01-12")).json()).toEqual({ days: 4, holidays: [] });
    const { id, days, status } = (await ask(c, "2027-01-08", "2027-01-12")).json();
    expect([days, status]).toEqual([4, "PENDING"]);
    expect(await casual(c)).toMatchObject({ yearlyDays: 12, used: 0, pending: 4, remaining: 8 });
    const holiday = (await admin.post("/holidays", { date: "2027-01-11", name: "Founders' day" })).json();
    expect((await approve(org, id)).json().days).toBe(3);
    expect(await casual(c)).toMatchObject({ used: 3, pending: 0, remaining: 9 });
    expect((await admin.send("DELETE", `/holidays/${holiday.id}`)).statusCode).toBe(204);
    expect(await casual(c)).toMatchObject({ used: 4, remaining: 8 });
  });
  it("keeps a balance per calendar year", async () => {
    const org = await t.organization();
    const c = await t.signedIn(org.employee.code);
    expect((await ask(c, "2026-12-31", "2027-01-02")).json().days).toBe(3);
    expect((await casual(c, 2026)).pending).toBe(1);
    expect((await casual(c, 2027)).pending).toBe(2);
  });
  it("refuses more than is left, but not for a type without a limit", async () => {
    const org = await t.organization();
    const c = await t.signedIn(org.employee.code);
    const refused = await ask(c, "2027-02-01", "2027-02-15");
    expect(refused.json().error).toMatchObject({ code: "NOT_ENOUGH_LEAVE", message: "This is 1 day more casual leave than you have left in 2027." });
    expect((await casual(c)).pending).toBe(0);
    expect((await ask(c, "2027-02-01", "2027-02-15", { type: "Unpaid leave" })).statusCode).toBe(201);
  });
  it("cannot spend the last days twice at the same moment", async () => {
    const org = await t.organization();
    const c = await t.signedIn(org.employee.code);
    // Six days each, so only two of the four fit.
    const answers = await Promise.all([["2027-02-01", "2027-02-06"], ["2027-02-08", "2027-02-13"], ["2027-02-15", "2027-02-20"], ["2027-02-22", "2027-02-27"]].map(([a, b]) => ask(c, a!, b)));
    expect(answers.map((a) => a.statusCode).sort()).toEqual([201, 201, 409, 409]);
    expect((await casual(c)).remaining).toBe(0);
  });
  it("refuses overlaps, days off, reversed, distant and pre-employment dates", async () => {
    const org = await t.organization();
    const c = await t.signedIn(org.employee.code);
    expect((await ask(c, "2027-01-04", "2027-01-06")).statusCode).toBe(201);
    expect(codeOf(await ask(c, "2027-01-06", "2027-01-07"))).toBe("OVERLAPS");
    expect(codeOf(await ask(c, "2027-01-10"))).toBe("NO_WORKING_DAYS");
    expect(codeOf(await ask(c, "2027-01-15", "2027-01-14"))).toBe("BAD_PERIOD");
    expect(codeOf(await ask(c, "2027-01-14", "2027-01-15", { halfDay: "FIRST" }))).toBe("BAD_PERIOD");
    expect(codeOf(await ask(c, "2026-11-20"))).toBe("TOO_FAR_BACK");
    expect(codeOf(await ask(c, "2028-01-03"))).toBe("TOO_FAR_AHEAD");
    w.setClock("10:00", "2026-01-05");
    expect(codeOf(await ask(await t.signedIn(org.employee.code), "2025-12-30"))).toBe("BEFORE_JOINING");
  });
  it("can be withdrawn while pending and before it starts, and frees the days", async () => {
    const org = await t.organization();
    const c = await t.signedIn(org.employee.code);
    const pending = (await ask(c, "2026-12-30")).json();
    expect((await c.post(`/leave/requests/${pending.id}/cancel`, { version: 0 })).json().status).toBe("CANCELLED");
    const later = await granted(org, c, "2027-01-04");
    expect((await c.post(`/leave/requests/${later}/cancel`, { version: 1 })).json().status).toBe("CANCELLED");
    expect((await casual(c)).remaining).toBe(12);
    const now = await granted(org, c, "2026-12-30");
    expect(codeOf(await c.post(`/leave/requests/${now}/cancel`, { version: 1 }))).toBe("LEAVE_STARTED");
    const admin = await t.signedIn(org.admin.code);
    expect((await admin.post(`/leave/requests/${now}/revoke`, { version: 1, note: "Needed for the launch" })).json()).toMatchObject({ status: "CANCELLED", decisionNote: "Needed for the launch" });
    expect((await c.get("/leave/requests")).json().total).toBe(3);
  });
});

describe("deciding on leave", () => {
  it("lets a manager decide for their own team only, with what they need to know", async () => {
    const org = await t.organization();
    const admin = await w.team(org);
    const teamId = (await admin.get("/teams")).json().items[0].id;
    const colleague = await org.add("employee", `${org.employee.code}-2`);
    const outsider = await org.add("employee", `${org.employee.code}-3`);
    await admin.patch(`/employees/${colleague.employeeId}`, { teamId });
    await granted(org, await t.signedIn(colleague.code), "2027-01-05");
    const mine = (await ask(await t.signedIn(org.employee.code), "2027-01-04", "2027-01-06")).json();
    const hidden = (await ask(await t.signedIn(outsider.code), "2027-01-04")).json();
    const manager = await t.signedIn(org.manager.code);
    const queue = (await manager.get("/leave/review")).json();
    expect(queue.total).toBe(1);
    expect(queue.items[0]).toMatchObject({ id: mine.id, days: 3, remaining: 9, worked: [], alsoAway: [`${colleague.code} Person`] });
    expect(codeOf(await manager.post(`/leave/requests/${hidden.id}/approve`, { version: 0 }))).toBe("NOT_FOUND");
    expect((await manager.post(`/leave/requests/${mine.id}/reject`, { version: 0, note: "Release week" })).json()).toMatchObject({ status: "REJECTED", decidedBy: `${org.manager.code} Person` });
    expect(codeOf(await manager.post(`/leave/requests/${mine.id}/approve`, { version: 0 }))).toBe("CHANGED");
    expect(codeOf(await manager.post(`/leave/requests/${mine.id}/approve`, { version: 1 }))).toBe("ALREADY_DECIDED");
  });
  it("stops people deciding on their own leave, in the API and in the database", async () => {
    const org = await t.organization();
    const manager = await t.signedIn(org.manager.code);
    const own = (await ask(manager, "2027-01-04")).json();
    expect(codeOf(await manager.post(`/leave/requests/${own.id}/approve`, { version: 0 }))).toBe("OWN_LEAVE");
    await expect(t.db.update(leaveRequests).set({ status: "APPROVED", decidedBy: org.manager.userId }).where(eq(leaveRequests.id, own.id))).rejects.toThrow();
    expect((await approve(org, own.id)).json().status).toBe("APPROVED");
  });
  it("keeps settings with admins and organizations apart", async () => {
    const [org, other] = [await t.organization(), await t.organization()];
    const foreign = (await ask(await t.signedIn(other.employee.code), "2027-01-04")).json();
    const admin = await t.signedIn(org.admin.code);
    expect(codeOf(await admin.post(`/leave/requests/${foreign.id}/approve`, { version: 0 }))).toBe("NOT_FOUND");
    expect(codeOf(await ask(admin, "2027-01-04"))).toBe("NOT_SCHEDULED");
    for (const person of [org.manager, org.employee]) {
      const c = await t.signedIn(person.code);
      expect(codeOf(await c.post("/holidays", { date: "2027-01-26", name: "Republic Day" }))).toBe("FORBIDDEN");
      expect(codeOf(await c.get("/leave/types"))).toBe("FORBIDDEN");
      expect((await c.get("/holidays?year=2027")).statusCode).toBe(200);
    }
    expect(codeOf(await (await t.signedIn(org.employee.code)).get("/leave/review"))).toBe("FORBIDDEN");
    const [type] = (await admin.get("/leave/types")).json().items;
    expect(codeOf(await (await t.signedIn(other.admin.code)).patch(`/leave/types/${type.id}`, { name: "X leave", paid: true, yearlyDays: 1, active: true }))).toBe("NOT_FOUND");
    expect(codeOf(await admin.post("/leave/types", { name: "casual LEAVE", paid: true, yearlyDays: 5, active: true }))).toBe("LEAVE_TYPE_TAKEN");
    expect((await admin.post("/leave/types", { name: "Study leave", paid: true, yearlyDays: 2.5, active: true })).statusCode).toBe(201);
    expect((await admin.post("/leave/types", { name: "Odd leave", paid: true, yearlyDays: 2.3, active: true })).statusCode).toBe(400);
  });
});

describe("leave and attendance", () => {
  const today = async (c: Client) => (await c.get("/attendance/today")).json();
  const dayOf = async (org: Org) => (await t.db.select().from(attendanceDays).where(and(eq(attendanceDays.employeeId, org.employee.employeeId))))[0]!;

  it("closes recording on a holiday and on approved leave, not on a pending request", async () => {
    const org = await t.organization();
    const c = await w.ready(org);
    const request = (await ask(c, "2026-12-30")).json();
    expect((await today(c)).next).toBe("MORNING_CHECK_IN");
    await approve(org, request.id);
    expect(await today(c)).toMatchObject({ shift: null, next: null, away: { kind: "LEAVE", name: "Casual leave" } });
    expect(codeOf(await w.record(c, "MORNING_CHECK_IN"))).toBe("AWAY");
    const admin = await t.signedIn(org.admin.code);
    // Others only see that someone is away, not why.
    expect((await admin.get("/attendance/live")).json().people.find((p: { person: { id: string } }) => p.person.id === org.employee.employeeId).away).toEqual({ kind: "LEAVE", name: "On leave" });
    await admin.post("/holidays", { date: "2026-12-30", name: "Company day" });
    expect((await today(c)).away).toEqual({ kind: "HOLIDAY", name: "Company day" });
  });
  it("asks for two photos on a half day and approves it clean", async () => {
    const org = await t.organization();
    const c = await w.ready(org);
    await granted(org, c, "2026-12-30", undefined, { halfDay: "FIRST" });
    expect(await today(c)).toMatchObject({ next: null, shift: { halfDay: "FIRST", start: "2026-12-30T08:45:00.000Z" } });
    w.setClock("14:15");
    await w.renew(c);
    expect((await w.record(c, "MORNING_CHECK_IN")).json().next).toBe("FINAL_CHECK_OUT");
    w.setClock("18:30");
    await w.renew(c);
    expect((await w.record(c, "FINAL_CHECK_OUT")).statusCode).toBe(200);
    const admin = await t.signedIn(org.admin.code);
    const [item] = (await admin.get("/attendance/review")).json().items;
    expect(item).toMatchObject({ halfDay: "FIRST", workedMinutes: 255, flags: [] });
    const lunch = { ...item.recorded, LUNCH_CHECK_OUT: "2026-12-30T10:00:00.000Z", AFTER_LUNCH_CHECK_IN: "2026-12-30T10:30:00.000Z" };
    expect(codeOf(await admin.post(`/attendance/days/${item.id}/correct`, { version: item.version, times: lunch, note: "x" }))).toBe("TIMES_OUT_OF_ORDER");
    expect((await admin.post("/attendance/review/approve-clean", { days: [{ id: item.id, version: item.version }] })).json().approved).toBe(1);
  });
  it("lets someone at work leave at midday once the afternoon is approved", async () => {
    const org = await t.organization();
    const c = await w.ready(org);
    await w.record(c, "MORNING_CHECK_IN");
    await granted(org, c, "2026-12-30", undefined, { halfDay: "SECOND" });
    expect(await today(c)).toMatchObject({ next: "FINAL_CHECK_OUT", shift: { halfDay: "SECOND", end: "2026-12-30T08:45:00.000Z" } });
    w.setClock("14:15");
    await w.renew(c);
    await w.record(c, "FINAL_CHECK_OUT");
    expect(await dayOf(org)).toMatchObject({ progress: "COMPLETED", halfDay: "SECOND" });
  });
  it("flags work recorded on leave or a holiday, and never bulk approves it", async () => {
    const org = await t.organization();
    const c = await w.ready(org);
    await w.workDay(c);
    const request = (await ask(c, "2026-12-30")).json();
    const admin = await t.signedIn(org.admin.code);
    expect((await admin.get("/leave/review")).json().items[0].worked).toEqual(["2026-12-30"]);
    await admin.post(`/leave/requests/${request.id}/approve`, { version: 0 });
    await admin.post("/holidays", { date: "2026-12-30", name: "Company day" });
    const [item] = (await admin.get("/attendance/review")).json().items;
    expect(item).toMatchObject({ workedMinutes: 480, flags: ["On approved leave", "Holiday"] });
    expect((await admin.post("/attendance/review/approve-clean", { days: [{ id: item.id, version: item.version }] })).json()).toEqual({ approved: 0, skipped: 1 });
  });
});
