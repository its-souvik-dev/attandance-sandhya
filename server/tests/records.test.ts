import { crc32, inflateRawSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { codeOf, start } from "./harness.js";
import { workday, type Client, type Org } from "./workday.js";

let t: Awaited<ReturnType<typeof start>>;
let w: ReturnType<typeof workday>;
beforeAll(async () => { t = await start(); w = workday(t); });
afterAll(() => t.stop());

const PERSONAL = { phone: "+91 98765 43210", email: "asha@example.com", dateOfBirth: "1998-04-12", address: "12 Lake Road", emergencyName: "Mira", emergencyPhone: "+91 90000 00000" };

/** An organization whose employee is on the manager's team. */
async function setUp() {
  w.setClock("09:30");
  const org = await t.organization();
  const admin = await w.team(org);
  return { org, admin, manager: await t.signedIn(org.manager.code), id: org.employee.employeeId };
}
const approveOnly = async (reviewer: Client) => {
  const [day] = (await reviewer.get("/attendance/review")).json().items;
  return reviewer.post(`/attendance/days/${day.id}/approve`, { version: day.version });
};
async function finishDay(org: Org, admin: Client, manager: Client, date?: string) {
  await w.workDay(await w.ready(org), undefined, date);
  await w.renew(admin);
  await w.renew(manager);
}

describe("employee records", () => {
  it("lets a manager see and edit only their own team, and only personal details", async () => {
    const { org, admin, manager, id } = await setUp();
    const other = await org.add("employee", `${org.employee.code}-O`);
    expect((await manager.get("/employees")).json().items.map((p: { id: string }) => p.id)).toEqual([id]);
    expect((await manager.patch(`/employees/${id}`, PERSONAL)).json()).toMatchObject(PERSONAL);
    expect(codeOf(await manager.get(`/employees/${other.employeeId}`))).toBe("NOT_FOUND");
    expect(codeOf(await manager.patch(`/employees/${other.employeeId}`, PERSONAL))).toBe("NOT_FOUND");
    for (const change of [{ roleId: org.roleIds.admin }, { teamId: null }, { shiftId: null }, { joinedOn: "2020-01-01" }]) expect(codeOf(await manager.patch(`/employees/${id}`, change))).toBe("FORBIDDEN");
    expect(codeOf(await manager.send("DELETE", `/employees/${id}`))).toBe("FORBIDDEN");
    expect(codeOf(await (await t.signedIn(org.employee.code)).get("/employees"))).toBe("FORBIDDEN");
    expect((await admin.get("/employees?search=98765")).json().items).toHaveLength(1);
  });
  it("rejects details that can't be right", async () => {
    const { admin, id } = await setUp();
    for (const bad of [{ phone: "call me" }, { email: "nope" }, { dateOfBirth: "1998-02-31" }, { dateOfBirth: "0001-01-01" }, { fullName: " " }, { salary: 5 }]) {
      expect((await admin.patch(`/employees/${id}`, bad)).statusCode, JSON.stringify(bad)).toBe(400);
    }
    expect(codeOf(await admin.patch(`/employees/${id}`, { dateOfBirth: "2020-01-01" }))).toBe("TOO_YOUNG");
    expect(codeOf(await admin.patch(`/employees/${id}`, { joinedOn: "2027-06-01" }))).toBe("JOINED_IN_FUTURE");
  });
  it("deletes a person from every list but keeps their attendance", async () => {
    const { org, admin, manager, id } = await setUp();
    await admin.patch(`/employees/${id}`, PERSONAL);
    await finishDay(org, admin, manager);
    const employee = await t.signedIn(org.employee.code);
    expect((await admin.send("DELETE", `/employees/${id}`)).statusCode).toBe(204);
    expect((await employee.get("/auth/me")).statusCode).toBe(401);
    expect((await t.client().login(org.employee.code)).statusCode).toBe(401);
    expect(codeOf(await admin.get(`/employees/${id}`))).toBe("NOT_FOUND");
    expect(codeOf(await admin.post(`/employees/${id}/status`, { status: "active" }))).toBe("NOT_FOUND");
    expect((await admin.get("/employees")).json().items).toHaveLength(2);
    expect((await admin.get("/attendance/records?from=2026-12-01&to=2026-12-31")).json().items).toMatchObject([{ person: { id, deleted: true } }]);
    expect(codeOf(await admin.send("DELETE", `/employees/${org.admin.employeeId}`))).toBe("OWN_ACCOUNT");
  });
});

const PERIOD = "from=2026-12-01&to=2026-12-31";
const food = (c: Client, body: object) => c.send("PUT", "/attendance/food", body);

describe("food cost", () => {
  it("is never added by itself, only by a manager or admin for a day", async () => {
    const { org, admin, manager, id } = await setUp();
    await finishDay(org, admin, manager);
    expect((await approveOnly(manager)).json().foodCost).toBeNull();
    const total = async () => (await admin.get(`/attendance/records?${PERIOD}`)).json().totals;
    expect(await total()).toEqual({ days: 1, approved: 1, approvedMinutes: 480, foodCost: 0 });

    expect((await food(manager, { date: "2026-12-30", employeeIds: [id], amount: 120.5 })).json()).toEqual({ days: 1, skipped: 0, billed: 0 });
    expect(await total()).toMatchObject({ foodCost: 120.5 });
    expect((await admin.get("/employees")).json().items.find((p: { id: string }) => p.id === id)).toMatchObject({ daysWorked: 1, foodCost: 120.5 });
    // Everyone with attendance that day; the others chosen are counted, not silently dropped.
    expect((await food(admin, { date: "2026-12-30", amount: 90 })).json()).toEqual({ days: 1, skipped: 0, billed: 0 });
    expect((await food(admin, { date: "2026-12-30", employeeIds: [id, org.manager.employeeId], amount: 90 })).json()).toEqual({ days: 1, skipped: 1, billed: 0 });
    await food(admin, { date: "2026-12-30", employeeIds: [id], amount: 0 });
    expect(await total()).toMatchObject({ foodCost: 0 });
    const log = (await admin.get("/audit?group=attendance")).json().items.filter((e: { action: string }) => e.action === "attendance.food_changed");
    expect(log.map((e: { details: { changes: Record<string, unknown> } }) => e.details.changes["Food cost"])).toEqual([{ from: 90, to: null }, { from: 120.5, to: 90 }, { from: null, to: 120.5 }]);
    expect(log[0]).toMatchObject({ workDate: "2026-12-30", person: { id } });
  });
  it("can't reach other teams, one's own day or a day without attendance", async () => {
    const { org, admin, manager, id } = await setUp();
    const stranger = await setUp();
    await w.workDay(await w.ready(org, "manager"));
    for (const c of [admin, manager, stranger.admin]) await w.renew(c);
    const own = { date: "2026-12-30", employeeIds: [org.manager.employeeId], amount: 50 };
    expect(codeOf(await food(manager, own))).toBe("NOBODY_WORKED");
    expect(codeOf(await food(stranger.admin, own))).toBe("NOBODY_WORKED");
    expect(codeOf(await food(admin, { ...own, employeeIds: [id] }))).toBe("NOBODY_WORKED");
    expect(codeOf(await food(await t.signedIn(org.employee.code), own))).toBe("FORBIDDEN");
    expect((await food(admin, own)).json()).toEqual({ days: 1, skipped: 0, billed: 0 });
    for (const bad of [{ amount: -1 }, { amount: 10.555 }, { amount: "5" }, { employeeIds: [] }, { date: "2026-02-31" }, { date: undefined }]) expect(codeOf(await food(admin, { ...own, ...bad })), JSON.stringify(bad)).toBe("INVALID_REQUEST");
  });
});

/** The text of every sheet, read the way a zip reader does: from the directory at the end. */
function sheetsOf(file: Buffer) {
  const end = file.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  const sheets: string[] = [];
  for (let i = 0, at = file.readUInt32LE(end + 16); i < file.readUInt16LE(end + 10); i++) {
    const [size, nameLength, local] = [file.readUInt32LE(at + 20), file.readUInt16LE(at + 28), file.readUInt32LE(at + 42)];
    const [name, start] = [file.toString("utf8", at + 46, at + 46 + nameLength), local + 30 + file.readUInt16LE(local + 26)];
    const raw = inflateRawSync(file.subarray(start, start + size));
    expect(crc32(raw)).toBe(file.readUInt32LE(at + 16));
    if (name.includes("worksheets/")) sheets.push(raw.toString());
    at += 46 + nameLength;
  }
  return sheets;
}

describe("exports", () => {
  it("gives everyone's attendance, or one group's, with a summary", async () => {
    const { org, admin, manager, id } = await setUp();
    await finishDay(org, admin, manager);
    await approveOnly(manager);
    await food(manager, { date: "2026-12-30", employeeIds: [id], amount: 75.5 });
    const all = await admin.get(`/attendance/export?${PERIOD}`);
    expect(all.headers["content-type"]).toContain("spreadsheetml");
    // The period stops at today; nothing is known about later dates.
    expect(all.headers["content-disposition"]).toBe('attachment; filename="attendance-2026-12-01-to-2026-12-30.xlsx"');
    const [summary, days] = sheetsOf(all.rawPayload);
    for (const text of [org.employee.code, org.manager.code, ">Approved hours<", "<v>75.5</v>", `<v>${480 / 1440}</v>`]) expect(summary).toContain(text);
    expect(summary).not.toContain(`>${org.admin.code}<`);
    expect(summary).toMatch(/>Org \d+ attendance report</);
    for (const text of [">Approved<", ">Absent<", `s="4"><v>${600 / 1440}</v>`]) expect(days).toContain(text);
    const managersFile = await admin.get(`/attendance/export?${PERIOD}&panel=manager`);
    expect(managersFile.headers["content-disposition"]).toContain('"attendance-managers-2026-12-01');
    const managers = sheetsOf(managersFile.rawPayload)[0]!;
    expect([managers.includes(org.manager.code), managers.includes(org.employee.code)]).toEqual([true, false]);
    // A manager's file holds their team only, from the day it became theirs.
    const [team, teamDays] = sheetsOf((await manager.get(`/attendance/export?${PERIOD}`)).rawPayload);
    expect([team!.includes(org.employee.code), team!.includes(org.manager.code), teamDays!.includes(">Absent<")]).toEqual([true, false, false]);
    expect((await admin.get("/audit?group=attendance")).json().items.filter((e: { action: string }) => e.action === "attendance.exported")).toHaveLength(3);
  });
  it("gives one person's report with their name and employee ID, safe from formulas", async () => {
    const { org, admin, manager, id } = await setUp();
    await admin.patch(`/employees/${id}`, { fullName: '=HYPERLINK("x") <b>&' });
    await finishDay(org, admin, manager);
    const response = await admin.get(`/attendance/export?${PERIOD}&employeeId=${id}`);
    expect(response.headers["content-disposition"]).toContain(`attendance-${org.employee.code}-2026-12-01`);
    const sheets = sheetsOf(response.rawPayload);
    expect(sheets).toHaveLength(1);
    expect(sheets[0]).toContain('t="inlineStr"><is><t xml:space="preserve">=HYPERLINK(&quot;x&quot;) &lt;b&gt;&amp;</t>');
    expect(sheets[0]).not.toContain("<f>");
    for (const text of [">Name<", ">Employee ID<", org.employee.code, ">Waiting for review<", ">Day off<"]) expect(sheets[0]).toContain(text);
    expect(sheets[0]).not.toContain(org.manager.code);
    expect((await admin.get("/audit?group=attendance")).json().items[0]).toMatchObject({ action: "attendance.exported", person: { id } });
  });
  it("refuses strangers, employees and impossible periods", async () => {
    const { org, admin, manager, id } = await setUp();
    const other = await setUp();
    expect(codeOf(await other.admin.get(`/attendance/export?${PERIOD}&employeeId=${id}`))).toBe("NOT_FOUND");
    expect(codeOf(await other.manager.get(`/attendance/export?${PERIOD}&employeeId=${id}`))).toBe("NOT_FOUND");
    expect(codeOf(await manager.get(`/attendance/export?${PERIOD}&employeeId=${org.manager.employeeId}`))).toBe("NOT_FOUND");
    expect(codeOf(await (await t.signedIn(org.employee.code)).get(`/attendance/export?${PERIOD}`))).toBe("FORBIDDEN");
    for (const [from, to, code] of [["2026-12-31", "2026-12-01", "DATES_OUT_OF_ORDER"], ["2025-01-01", "2026-12-01", "PERIOD_TOO_LONG"], ["2027-01-01", "2027-01-31", "PERIOD_IN_FUTURE"]]) expect(codeOf(await admin.get(`/attendance/export?from=${from}&to=${to}`))).toBe(code);
  });
});

describe("attendance records", () => {
  it("gives a reason for every date of a person's month", async () => {
    const { org, admin, manager, id } = await setUp();
    await admin.post("/holidays", { date: "2026-12-25", name: "Christmas" });
    await finishDay(org, admin, manager);
    const { days, totals } = (await admin.get(`/attendance/people/${id}?month=2026-12`)).json();
    const kind = (date: string) => days.find((d: { date: string }) => d.date === date).kind;
    expect(days).toHaveLength(31);
    expect(["2026-12-24", "2026-12-25", "2026-12-27", "2026-12-30", "2026-12-31"].map(kind)).toEqual(["ABSENT", "HOLIDAY", "OFF", "WORKED", "UPCOMING"]);
    // 27 working days in December, less the holiday, today and tomorrow.
    expect(totals).toMatchObject({ worked: 1, absent: 24, waiting: 1 });
    // The manager's team only started today, so earlier dates are not theirs to see.
    expect((await manager.get(`/attendance/people/${id}?month=2026-12`)).json().days.map((d: { date: string }) => d.date)).toEqual(["2026-12-30", "2026-12-31"]);
  });
  it("keeps other teams and organizations out", async () => {
    const [a, b] = [await setUp(), await setUp()];
    await finishDay(a.org, a.admin, a.manager);
    await w.renew(b.admin);
    await w.renew(b.manager);
    const path = "/attendance/records?from=2026-12-01&to=2026-12-31";
    expect((await b.admin.get(path)).json().items).toEqual([]);
    expect((await b.manager.get(path)).json().items).toEqual([]);
    expect((await a.manager.get(path)).json().items).toHaveLength(1);
    expect(codeOf(await b.admin.get(`/attendance/people/${a.id}?month=2026-12`))).toBe("NOT_FOUND");
    expect(codeOf(await a.manager.get(`/attendance/people/${a.org.admin.employeeId}?month=2026-12`))).toBe("NOT_FOUND");
    expect(codeOf(await a.admin.get("/attendance/records?from=2026-12-31&to=2026-12-01"))).toBe("DATES_OUT_OF_ORDER");
  });
});

describe("audit log", () => {
  it("says who changed what, without copying personal details", async () => {
    const { org, admin, manager, id } = await setUp();
    await manager.patch(`/employees/${id}`, { ...PERSONAL, jobTitle: "Designer" });
    const log = await admin.get("/audit?group=people");
    const [entry] = log.json().items;
    expect(entry).toMatchObject({ action: "employee.updated", actor: { employeeCode: org.manager.code }, person: { id }, details: { changes: { "Job title": { from: null, to: "Designer" }, Phone: null } } });
    for (const secret of [PERSONAL.phone, PERSONAL.address, PERSONAL.email]) expect(log.body).not.toContain(secret);
    expect(codeOf(await manager.get("/audit"))).toBe("FORBIDDEN");
  });
  it("pages through everything once, and names the day and person", async () => {
    const { org, admin, manager } = await setUp();
    await finishDay(org, admin, manager);
    const all = (await admin.get("/audit?limit=100")).json().items.map((e: { id: string }) => e.id);
    const seen: string[] = [];
    for (let before = ""; ;) {
      const page = (await admin.get(`/audit?limit=3${before && `&before=${before}`}`)).json();
      seen.push(...page.items.map((e: { id: string }) => e.id));
      if (!page.nextBefore) break;
      before = page.nextBefore;
    }
    expect(seen).toEqual(all);
    const recorded = (await admin.get(`/audit?group=attendance&search=${org.employee.code}`)).json().items.filter((e: { action: string }) => e.action === "attendance.recorded");
    expect(recorded).toHaveLength(4);
    expect(recorded[0]).toMatchObject({ workDate: "2026-12-30", person: { employeeCode: org.employee.code } });
  });
});

describe("server-side validation", () => {
  type Operation = { requestBody?: object; parameters?: { in: string; name: string }[] };
  const operations = () => Object.entries(t.app.swagger().paths!).flatMap(([path, methods]) => Object.entries(methods as Record<string, Operation>).map(([method, operation]) => ({
    method: method.toUpperCase() as "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: path.replace("/api/v1", "").replace(/\{\w+\}/g, "01990000-0000-7000-8000-000000000000"), operation,
  })));

  it("refuses unknown fields, wrong types and hidden characters on every route that takes a body", async () => {
    const { org } = await setUp();
    const withBody = operations().filter(({ operation, path }) => operation.requestBody && path !== "/auth/login");
    expect(withBody.length).toBeGreaterThan(20);
    const [admin, employee] = [await t.signedIn(org.admin.code), await t.signedIn(org.employee.code)];
    for (const { method, path } of withBody) {
      const c = path.includes("reply") || path.includes("uploads") ? employee : admin;
      for (const body of [{ unexpected: true }, [], { name: 5, version: "x", note: {} }, { fullName: "a\u0000b", name: "a\u0000b", note: "a\u0000b" }]) {
        const response = await c.send(method, path, body, { "idempotency-key": "01990000-0000-7000-8000-000000000000" });
        expect(response.statusCode, `${method} ${path} ${JSON.stringify(body)}`).toBe(400);
      }
    }
  });
  it("answers junk in the address with a clear refusal, never a server error", async () => {
    const { org } = await setUp();
    const c = await t.signedIn(org.admin.code);
    const dashes = "-".repeat(36);
    const junk = ["a%00b", "0000-01-01", "99999999999999999999", "%25%27--", dashes, Buffer.from(`Name\u0000${dashes}`).toString("base64url")];
    for (const { method, path, operation } of operations().filter((o) => o.method === "GET")) {
      for (const { name } of (operation.parameters ?? []).filter((p) => p.in === "query")) {
        for (const value of junk) expect((await c.send(method, `${path}?${name}=${value}`)).statusCode, `${path}?${name}=${value}`).toBeLessThan(500);
      }
    }
    for (const id of ["1", dashes, "a%00b"]) expect((await c.get(`/employees/${id}`)).statusCode).toBe(400);
    c.jar.set("rt", `${dashes}.x`);
    expect((await c.post("/auth/refresh")).statusCode).toBe(401);
  });
});
