import { randomBytes, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { attendanceDays, attendanceEvents, attendanceMedia, attendanceReviews, auditLogs, shifts } from "../src/database/schema.js";
import { EVENT_ORDER } from "../src/modules/attendance/rules.js";
import { purgePhotos } from "../src/purge-photos.js";
import { codeOf, start } from "./harness.js";
import { workday } from "./workday.js";

type Work = ReturnType<typeof workday>;

let t: Awaited<ReturnType<typeof start>>;
let setClock: Work["setClock"], photo: Work["photo"], claimFor: Work["claimFor"], open: Work["open"], put: Work["put"], record: Work["record"], renew: Work["renew"], workDay: Work["workDay"], team: Work["team"], ready: Work["ready"];
beforeAll(async () => { t = await start(); ({ setClock, photo, claimFor, open, put, record, renew, workDay, team, ready } = workday(t)); });
afterAll(() => t.stop());

beforeEach(() => setClock("10:00"));

const dayOf = async (employeeId: string) => (await t.db.select().from(attendanceDays).where(eq(attendanceDays.employeeId, employeeId)))[0]!;

describe("recording", () => {
  it("records the four steps in order with server times, then hands the day to review", async () => {
    const org = await t.organization();
    const c = await ready(org);
    expect((await c.get("/attendance/today")).json()).toMatchObject({ next: "MORNING_CHECK_IN", recorded: {}, shift: { name: "General", workDate: "2026-12-30" } });
    await workDay(c);
    const today = (await c.get("/attendance/today")).json();
    expect(today.next).toBeNull();
    expect(today.recorded.MORNING_CHECK_IN).toBe("2026-12-30T04:30:00.000Z");
    expect(await dayOf(org.employee.employeeId)).toMatchObject({ progress: "COMPLETED", approval: "PENDING" });
    expect((await c.get("/attendance/history")).json().items[0]).toMatchObject({ workedMinutes: 480, lunchMinutes: 30, flags: [] });
    const view = await fetch(today.photos.FINAL_CHECK_OUT);
    expect([view.status, view.headers.get("content-type")]).toEqual([200, "image/webp"]);
    expect((await fetch(today.photos.FINAL_CHECK_OUT.split("?")[0])).status).toBe(403);
  });
  it("creates one event from 50 simultaneous attempts", async () => {
    const org = await t.organization();
    const c = await ready(org);
    const bytes = await Promise.all(Array.from({ length: 25 }, () => photo(80, 80)));
    const sessions = await Promise.all(bytes.map((b) => open(c, claimFor("MORNING_CHECK_IN", b))));
    expect(sessions.every((s) => s.statusCode === 200)).toBe(true);
    await Promise.all(sessions.map((s, i) => put(s.json().uploadUrl, bytes[i]!)));
    // Every photo is finalized twice; the per-person limit of 30 a minute may refuse some, never record more.
    const answers = await Promise.all([...sessions, ...sessions].map((s) => c.post(`/attendance/uploads/${s.json().sessionId}/finalize`)));
    expect(answers.some((a) => a.statusCode === 200)).toBe(true);
    expect(answers.every((a) => [200, 409, 429].includes(a.statusCode))).toBe(true);
    const day = await dayOf(org.employee.employeeId);
    expect(await t.db.select().from(attendanceEvents).where(eq(attendanceEvents.dayId, day.id))).toHaveLength(1);
    expect(day.progress).toBe("WORKING_MORNING");
  });
  it("keeps the time of the accepted photo when the upload is slow, and repeats safely", async () => {
    const org = await t.organization();
    const c = await ready(org);
    const bytes = await photo();
    const [claim, key] = [claimFor("MORNING_CHECK_IN", bytes), randomUUID()];
    const first = (await open(c, claim, key)).json();
    setClock("10:07");
    const again = (await open(c, claim, key)).json();
    expect(again).toMatchObject({ sessionId: first.sessionId, occurredAt: first.occurredAt, recorded: false });
    expect(codeOf(await c.post(`/attendance/uploads/${first.sessionId}/finalize`))).toBe("PHOTO_NOT_UPLOADED");
    await put(again.uploadUrl, bytes);
    const done = await c.post(`/attendance/uploads/${first.sessionId}/finalize`);
    expect(done.json().recorded.MORNING_CHECK_IN).toBe("2026-12-30T04:30:00.000Z");
    expect((await c.post(`/attendance/uploads/${first.sessionId}/finalize`)).json().recorded).toEqual(done.json().recorded);
    expect((await open(c, claim, key)).json().recorded).toBe(true);
    expect(codeOf(await open(c, { ...claim, sha256: "0".repeat(64) }, key))).toBe("KEY_REUSED");
  });
  it("never backdates: after ten minutes a new attempt gets a new time, and the first stays visible", async () => {
    const org = await t.organization();
    const c = await ready(org);
    const bytes = await photo();
    const [claim, key] = [claimFor("MORNING_CHECK_IN", bytes), randomUUID()];
    const { sessionId, uploadUrl } = (await open(c, claim, key)).json();
    await put(uploadUrl, bytes);
    setClock("10:11");
    await renew(c);
    expect(codeOf(await c.post(`/attendance/uploads/${sessionId}/finalize`))).toBe("UPLOAD_EXPIRED");
    expect(codeOf(await open(c, claim, key))).toBe("UPLOAD_EXPIRED");
    expect((await record(c, "MORNING_CHECK_IN")).json().recorded.MORNING_CHECK_IN).toBe("2026-12-30T04:41:00.000Z");
    const detail = (await c.get(`/attendance/days/${(await dayOf(org.employee.employeeId)).id}`)).json();
    expect(detail.attempts).toEqual([{ event: "MORNING_CHECK_IN", at: "2026-12-30T04:30:00.000Z" }]);
  });
  it("refuses steps out of order, before the shift opens, on a day off and without the notice", async () => {
    const org = await t.organization();
    const c = await t.signedIn(org.employee.code);
    expect(codeOf(await record(c, "MORNING_CHECK_IN"))).toBe("NOTICE_REQUIRED");
    await c.post("/attendance/notice");
    expect(codeOf(await record(c, "FINAL_CHECK_OUT"))).toBe("EVENT_OUT_OF_SEQUENCE");
    expect((await record(c, "MORNING_CHECK_IN")).statusCode).toBe(200);
    expect(codeOf(await record(c, "MORNING_CHECK_IN"))).toBe("EVENT_OUT_OF_SEQUENCE");
    setClock("07:30", "2026-12-31");
    const early = await ready(org);
    expect(codeOf(await record(early, "MORNING_CHECK_IN"))).toBe("OUTSIDE_SHIFT");
    setClock("11:00", "2027-01-03");
    const sunday = await ready(org);
    expect((await sunday.get("/attendance/today")).json()).toMatchObject({ shift: null, next: null });
    expect(codeOf(await record(sunday, "MORNING_CHECK_IN"))).toBe("NO_SHIFT");
    setClock("10:00");
    expect(codeOf(await record(await ready(org, "manager"), "MORNING_CHECK_IN"))).toBeUndefined();
    const admin = await t.signedIn(org.admin.code);
    expect(codeOf(await record(admin, "MORNING_CHECK_IN"))).toBe("NO_SHIFT");
  });
  it("accepts only the photo that was announced, intact, small and fresh", async () => {
    const org = await t.organization();
    const c = await ready(org);
    const attempt = async (sent: Buffer, claimed = sent) => {
      const { sessionId, uploadUrl } = (await open(c, claimFor("MORNING_CHECK_IN", claimed))).json();
      await t.storage.writeOnce(`staging/${org.organizationId}/${sessionId}`, sent, "image/webp");
      expect(uploadUrl).toContain("X-Amz-Signature");
      return codeOf(await c.post(`/attendance/uploads/${sessionId}/finalize`));
    };
    const good = await photo();
    expect(await attempt(await photo(), good)).toBe("BAD_PHOTO");
    expect(await attempt(Buffer.from("<script>not a photo</script>"))).toBe("BAD_PHOTO");
    expect(await attempt(good.subarray(0, good.length - 200))).toBe("BAD_PHOTO");
    expect(await attempt(await photo(700, 300))).toBe("BAD_PHOTO");
    expect(await attempt(await photo(320, 240, "jpeg"))).toBe("BAD_PHOTO");
    expect(await attempt(await sharp(good).withExif({ IFD0: { Make: "Phone" } }).webp().toBuffer())).toBe("BAD_PHOTO");
    expect(await attempt(randomBytes(200_001), good)).toBe("BAD_PHOTO");
    expect((await open(c, { ...claimFor("MORNING_CHECK_IN", good), bytes: 200_001 })).statusCode).toBe(400);
    expect(await attempt(good)).toBeUndefined();
    expect(codeOf(await open(c, claimFor("LUNCH_CHECK_OUT", good)))).toBe("PHOTO_REUSED");
  });
  it("stores a JPEG from an iPhone as WebP under 200 KB", async () => {
    const org = await t.organization();
    setClock("10:00");
    const c = await ready(org);
    const jpeg = await photo(640, 480, "jpeg");
    const { sessionId, uploadUrl } = (await open(c, claimFor("MORNING_CHECK_IN", jpeg, "image/jpeg"))).json();
    expect((await put(uploadUrl, jpeg, "image/jpeg")).status).toBe(200);
    const link = (await c.post(`/attendance/uploads/${sessionId}/finalize`)).json().photos.MORNING_CHECK_IN;
    const view = await fetch(link);
    const stored = Buffer.from(await view.arrayBuffer());
    expect([view.headers.get("content-type"), (await sharp(stored).metadata()).format]).toEqual(["image/webp", "webp"]);
    expect(stored.length).toBeLessThanOrEqual(200_000);
    expect(codeOf(await open(c, claimFor("LUNCH_CHECK_OUT", jpeg, "image/jpeg")))).toBe("PHOTO_REUSED");
  });
  it("closes a forgotten day as it is and leaves the next one free", async () => {
    const org = await t.organization();
    const c = await ready(org);
    await workDay(c, ["10:00", "13:30"]);
    setClock("09:55", "2026-12-31");
    await renew(c);
    expect((await c.get("/attendance/today")).json()).toMatchObject({ next: "MORNING_CHECK_IN", recorded: {}, shift: { workDate: "2026-12-31" } });
    expect((await c.get("/attendance/history")).json().items[0]).toMatchObject({ progress: "INCOMPLETE", approval: "PENDING", flags: ["2 events missing"] });
  });
  it("keeps an overnight shift on one date, and a started day on its shift", async () => {
    const org = await t.organization();
    const admin = await t.signedIn(org.admin.code);
    const shape = { workingDays: [3, 4], plannedLunchMinutes: 45, lateGraceMinutes: 5, earlyGraceMinutes: 5 };
    const night = (await admin.post("/shifts", { ...shape, name: "Night", startTime: "22:00", endTime: "06:00" })).json();
    expect((await admin.patch(`/employees/${org.employee.employeeId}`, { shiftId: night.id })).json().shift).toEqual({ id: night.id, name: "Night" });
    setClock("22:01");
    const c = await ready(org);
    expect((await record(c, "MORNING_CHECK_IN")).statusCode).toBe(200);
    await t.db.update(shifts).set({ startTime: "23:00", name: "Later" }).where(eq(shifts.id, night.id));
    for (const [time, type] of [["01:30", 1], ["02:00", 2], ["06:00", 3]] as const) {
      setClock(time, "2026-12-31");
      await renew(c);
      expect((await record(c, EVENT_ORDER[type])).statusCode).toBe(200);
    }
    const days = await t.db.select().from(attendanceDays).where(eq(attendanceDays.employeeId, org.employee.employeeId));
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({ workDate: "2026-12-30", shiftName: "Night", progress: "COMPLETED" });
    expect((await c.get("/attendance/history")).json().items[0].workedMinutes).toBe(449);
  });
});

describe("review", () => {
  it("lets a manager approve their own team's day, and nobody else's", async () => {
    const org = await t.organization();
    await team(org);
    const outsider = await org.add("employee", `${org.employee.code}-2`);
    await workDay(await ready(org));
    setClock("10:00");
    const other = await t.signedIn(outsider.code);
    await other.post("/attendance/notice");
    await workDay(other);
    const manager = await t.signedIn(org.manager.code);
    const queue = (await manager.get("/attendance/review")).json();
    expect(queue.total).toBe(1);
    const [item] = queue.items;
    expect(item).toMatchObject({ person: { employeeCode: org.employee.code }, workedMinutes: 480, flags: [] });
    const done = await manager.post(`/attendance/days/${item.id}/approve`, { version: item.version });
    expect(done.json()).toMatchObject({ approval: "APPROVED", approvedMinutes: 480, history: [{ kind: "APPROVED", minutes: 480 }] });
    expect(codeOf(await manager.post(`/attendance/days/${item.id}/approve`, { version: item.version }))).toBe("CHANGED");
    const hidden = await dayOf(outsider.employeeId);
    expect(codeOf(await manager.get(`/attendance/days/${hidden.id}`))).toBe("NOT_FOUND");
    expect(codeOf(await manager.post(`/attendance/days/${hidden.id}/approve`, { version: hidden.version }))).toBe("NOT_FOUND");
    const views = await t.db.select().from(auditLogs).where(sql`${auditLogs.action} = 'attendance.photos_viewed' and ${auditLogs.actorUserId} = ${org.manager.userId}`);
    expect(views).toHaveLength(1);
    await manager.get(`/attendance/days/${item.id}`);
    expect(await t.db.$count(auditLogs, sql`${auditLogs.action} = 'attendance.photos_viewed' and ${auditLogs.actorUserId} = ${org.manager.userId}`)).toBe(1);
    // The person can see their own day, but no review functions.
    const employee = await t.signedIn(org.employee.code);
    expect((await employee.get(`/attendance/days/${item.id}`)).json()).toMatchObject({ own: true, approval: "APPROVED" });
    expect(codeOf(await employee.get(`/attendance/days/${hidden.id}`))).toBe("NOT_FOUND");
    for (const path of ["/attendance/review", "/attendance/live", "/shifts"]) expect(codeOf(await employee.get(path))).toBe("FORBIDDEN");
  });
  it("stops people deciding on their own day, in the API and in the database", async () => {
    const org = await t.organization();
    const manager = await ready(org, "manager");
    await workDay(manager);
    const day = await dayOf(org.manager.employeeId);
    expect(codeOf(await manager.post(`/attendance/days/${day.id}/approve`, { version: day.version }))).toBe("OWN_ATTENDANCE");
    expect((await manager.get("/attendance/review")).json().total).toBe(0);
    await expect(t.db.insert(attendanceReviews).values({ organizationId: org.organizationId, dayId: day.id, revision: 9, kind: "APPROVED", actorUserId: org.manager.userId, createdAt: t.clock.now })).rejects.toThrow();
    const admin = await t.signedIn(org.admin.code);
    expect((await admin.post(`/attendance/days/${day.id}/approve`, { version: day.version })).json().approval).toBe("APPROVED");
  });
  it("corrects a missing time without touching the original, and revises an approval", async () => {
    const org = await t.organization();
    await team(org);
    const employee = await ready(org);
    await workDay(employee, ["10:00", "13:30", "14:00"]);
    setClock("09:00", "2026-12-31");
    await renew(employee);
    const [mine] = (await employee.get("/attendance/history")).json().items;
    const times = { ...mine.recorded, FINAL_CHECK_OUT: "2026-12-30T13:00:00.000Z" };
    const asked = await employee.post(`/attendance/days/${mine.id}/request-correction`, { version: mine.version, times, note: "Phone battery died" });
    expect(asked.json()).toMatchObject({ approval: "PENDING", requested: times });
    const manager = await t.signedIn(org.manager.code);
    expect(codeOf(await manager.post(`/attendance/days/${mine.id}/approve`, { version: mine.version + 1 }))).toBe("INCOMPLETE");
    expect(codeOf(await manager.post(`/attendance/days/${mine.id}/correct`, { version: mine.version + 1, times, note: "ok" }))).toBe("FORBIDDEN");
    const admin = await t.signedIn(org.admin.code);
    const act = (path: string, version: number, body: object = {}) => admin.post(`/attendance/days/${mine.id}/${path}`, { version, ...body });
    expect(codeOf(await act("correct", mine.version + 1, { times: { ...times, FINAL_CHECK_OUT: times.LUNCH_CHECK_OUT }, note: "x" }))).toBe("TIMES_OUT_OF_ORDER");
    expect(codeOf(await act("correct", mine.version + 1, { times: { MORNING_CHECK_IN: "2026-12-30T16:00:00.000Z", LUNCH_CHECK_OUT: "2026-12-30T17:00:00.000Z", AFTER_LUNCH_CHECK_IN: "2026-12-30T18:00:00.000Z", FINAL_CHECK_OUT: "2026-12-31T05:00:00.000Z" }, note: "x" }))).toBe("TIMES_IN_FUTURE");
    expect((await act("correct", mine.version + 1, { times, note: "Confirmed with the team" })).json()).toMatchObject({ workedMinutes: 480, flags: ["Times corrected"], requested: null });
    expect((await act("approve", mine.version + 2)).json().approvedMinutes).toBe(480);
    const revised = await act("correct", mine.version + 3, { times: { ...times, FINAL_CHECK_OUT: "2026-12-30T12:30:00.000Z" }, note: "Left at six" });
    expect(revised.json()).toMatchObject({ approval: "APPROVED", approvedMinutes: 450, recorded: mine.recorded });
    expect(revised.json().history.map((h: { kind: string }) => h.kind)).toEqual(["CORRECTION_REQUESTED", "CORRECTED", "APPROVED", "CORRECTED"]);
  });
  it("carries a question to the employee and the answer back", async () => {
    const org = await t.organization();
    const employee = await ready(org);
    await workDay(employee);
    const admin = await t.signedIn(org.admin.code);
    const day = await dayOf(org.employee.employeeId);
    await admin.post(`/attendance/days/${day.id}/ask`, { version: day.version, note: "Where were you after lunch?" });
    const [waiting] = (await employee.get("/attendance/history")).json().items;
    expect(waiting).toMatchObject({ approval: "CLARIFICATION", reviewerNote: "Where were you after lunch?" });
    expect((await employee.post(`/attendance/days/${day.id}/reply`, { version: waiting.version, note: "At the client's office" })).json().approval).toBe("PENDING");
    expect((await admin.post(`/attendance/days/${day.id}/reject`, { version: waiting.version + 1, note: "Not agreed" })).json().approval).toBe("REJECTED");
    expect(codeOf(await admin.post(`/attendance/days/${day.id}/approve`, { version: waiting.version + 2 }))).toBe("ALREADY_DECIDED");
  });
  it("bulk approves only days with nothing unusual", async () => {
    const org = await t.organization();
    const late = await org.add("employee", `${org.employee.code}-3`);
    await workDay(await ready(org));
    setClock("10:00");
    const c = await t.signedIn(late.code);
    await c.post("/attendance/notice");
    await workDay(c, ["10:45", "13:30", "14:00", "18:30"]);
    const admin = await t.signedIn(org.admin.code);
    const { items } = (await admin.get("/attendance/review")).json();
    expect((await admin.post("/attendance/review/approve-clean", { days: items.map(({ id, version }: { id: string; version: number }) => ({ id, version })) })).json()).toEqual({ approved: 1, skipped: 1 });
    expect((await admin.get("/attendance/review")).json().items[0].flags).toEqual(["45 min late"]);
  });
  it("never bulk approves a day the employee has written about", async () => {
    const org = await t.organization();
    const employee = await ready(org);
    await workDay(employee);
    const admin = await t.signedIn(org.admin.code);
    const bulk = async () => {
      const { items } = (await admin.get("/attendance/review")).json();
      const result = (await admin.post("/attendance/review/approve-clean", { days: items.map(({ id, version }: { id: string; version: number }) => ({ id, version })) })).json();
      return [items[0].flags, result];
    };
    const [day] = (await employee.get("/attendance/history")).json().items;
    await admin.post(`/attendance/days/${day.id}/ask`, { version: day.version, note: "All fine?" });
    await employee.post(`/attendance/days/${day.id}/reply`, { version: day.version + 1, note: "I left at five" });
    expect(await bulk()).toEqual([["Replied to a question"], { approved: 0, skipped: 1 }]);
    await employee.post(`/attendance/days/${day.id}/request-correction`, { version: day.version + 2, times: { ...day.recorded, FINAL_CHECK_OUT: "2026-12-30T11:30:00.000Z" }, note: "Left at five" });
    expect(await bulk()).toEqual([["Asked for a correction"], { approved: 0, skipped: 1 }]);
  });
  it("shows where the team is now", async () => {
    const org = await t.organization();
    await team(org);
    await record(await ready(org), "MORNING_CHECK_IN");
    const live = (await (await t.signedIn(org.manager.code)).get("/attendance/live")).json();
    expect(live.people).toHaveLength(1);
    expect(live.people[0]).toMatchObject({ person: { employeeCode: org.employee.code }, recorded: { MORNING_CHECK_IN: "2026-12-30T04:30:00.000Z" } });
    expect((await (await t.signedIn(org.admin.code)).get("/attendance/live")).json().people).toHaveLength(2);
  });
});

describe("safeguards", () => {
  it("keeps recorded events and decisions append-only", async () => {
    const org = await t.organization();
    await workDay(await ready(org));
    await expect(t.db.execute(sql`update attendance_events set occurred_at = now()`)).rejects.toThrow();
    await expect(t.db.execute(sql`delete from attendance_events`)).rejects.toThrow();
    const day = await dayOf(org.employee.employeeId);
    await (await t.signedIn(org.admin.code)).post(`/attendance/days/${day.id}/approve`, { version: day.version });
    await expect(t.db.execute(sql`delete from attendance_reviews`)).rejects.toThrow();
  });
  it("hides one organization's days from another", async () => {
    const [a, b] = [await t.organization(), await t.organization()];
    await workDay(await ready(b));
    const day = await dayOf(b.employee.employeeId);
    const admin = await t.signedIn(a.admin.code);
    expect(codeOf(await admin.get(`/attendance/days/${day.id}`))).toBe("NOT_FOUND");
    expect(codeOf(await admin.post(`/attendance/days/${day.id}/approve`, { version: day.version }))).toBe("NOT_FOUND");
    expect((await admin.get("/attendance/review")).json().total).toBe(0);
  });
  it("deletes photos after a year but keeps the record", async () => {
    const org = await t.organization();
    const c = await ready(org);
    await record(c, "MORNING_CHECK_IN");
    const { MORNING_CHECK_IN: link } = (await c.get("/attendance/today")).json().photos;
    // Other tests share this database, so only this organization's photos may be due.
    await t.db.update(attendanceMedia).set({ retainUntil: new Date("2020-01-01") }).where(eq(attendanceMedia.organizationId, org.organizationId));
    expect(await purgePhotos(t.db, t.storage, new Date("2020-01-02"))).toBe(1);
    expect((await fetch(link)).status).toBe(404);
    expect((await c.get("/attendance/today")).json()).toMatchObject({ photos: {}, recorded: { MORNING_CHECK_IN: "2026-12-30T04:30:00.000Z" } });
  });
});
