import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { auditLogs, rolePermissions, roles, userRoles } from "../src/database/schema.js";
import { insertPerson } from "../src/database/bootstrap.js";
import { loggable } from "../src/plugins/errors.js";
import { codeOf, PASSWORD, start } from "./harness.js";

/** Numbers the next IDs must draw, to force two people onto the same one. */
const draws = vi.hoisted(() => [] as number[]);
vi.mock("node:crypto", async (original) => {
  const real = await original<typeof import("node:crypto")>();
  return { ...real, randomInt: (min: number, max: number) => draws.shift() ?? real.randomInt(min, max) };
});

let t: Awaited<ReturnType<typeof start>>;
beforeAll(async () => { t = await start(); });
afterAll(() => t.stop());

const DEFAULT = "welcome-2026";

describe("admin creates accounts", () => {
  it("creates an employee who signs in with the new ID and default password", async () => {
    const org = await t.organization();
    const admin = await t.signedIn(org.admin.code);
    const created = await admin.post("/employees", { fullName: "Asha Sen", roleId: org.roleIds.employee, defaultPassword: DEFAULT });
    expect(created.statusCode).toBe(201);
    const { employeeCode } = created.json();
    expect(employeeCode).toMatch(/^EMP\d{5}$/);
    const asha = await t.signedIn(employeeCode, DEFAULT);
    expect((await asha.get("/auth/me")).json()).toMatchObject({ fullName: "Asha Sen", role: { panel: "employee" }, mustChangePassword: true });
    expect(created.body).not.toContain(DEFAULT);
    const log = await t.db.select().from(auditLogs).where(eq(auditLogs.organizationId, org.organizationId));
    expect(JSON.stringify(log)).not.toContain(DEFAULT);
  });
  it("never gives two people the same ID, even at the same moment", async () => {
    const org = await t.organization();
    const admin = await t.signedIn(org.admin.code);
    const made = await Promise.all(Array.from({ length: 8 }, (_, i) => admin.post("/employees", { fullName: `Person ${i}`, roleId: org.roleIds.employee, defaultPassword: DEFAULT })));
    expect(made.map((r) => r.statusCode)).toEqual(Array(8).fill(201));
    expect(new Set(made.map((r) => r.json().employeeCode)).size).toBe(8);
    const taken = Number(made[0]!.json().employeeCode.slice(3));
    draws.push(taken, taken);
    const next = await admin.post("/employees", { fullName: "Next", defaultPassword: DEFAULT });
    expect([next.statusCode, draws.length]).toEqual([201, 0]);
    expect(next.json().employeeCode).not.toBe(`EMP${taken}`);
    expect((await admin.post("/employees", { fullName: "Copy", employeeCode: "EMP1", defaultPassword: DEFAULT })).statusCode).toBe(400);
  });
  it("rejects a default password that is short or contains the ID", async () => {
    const org = await t.organization();
    const admin = await t.signedIn(org.admin.code);
    expect((await admin.post("/employees", { fullName: "Someone", defaultPassword: "short" })).statusCode).toBe(400);
    expect(codeOf(await admin.post(`/employees/${org.employee.employeeId}/reset-password`, { defaultPassword: `${org.employee.code}123` }))).toBe("PASSWORD_CONTAINS_ID");
  });
  it("adds a manager with an MGR ID who leads the chosen teams at once", async () => {
    const org = await t.organization();
    const admin = await t.signedIn(org.admin.code);
    const team = (await admin.post("/teams", { name: "Sales", managerId: org.manager.employeeId })).json();
    const created = await admin.post("/employees", { fullName: "Nila Das", roleId: org.roleIds.manager, managesTeamIds: [team.id], defaultPassword: DEFAULT });
    expect(created.json()).toMatchObject({ employeeCode: expect.stringMatching(/^MGR\d{5}$/), role: { panel: "manager" } });
    expect((await admin.get("/teams")).json().items).toMatchObject([{ name: "Sales", manager: { fullName: "Nila Das" } }]);
    expect(codeOf(await admin.post("/employees", { fullName: "Not One", managesTeamIds: [team.id], defaultPassword: DEFAULT }))).toBe("NOT_A_MANAGER");
  });
  it("lets a manager add employees to their own teams and nothing more", async () => {
    const org = await t.organization();
    const [admin, manager] = [await t.signedIn(org.admin.code), await t.signedIn(org.manager.code)];
    const mine = (await admin.post("/teams", { name: "Mine", managerId: org.manager.employeeId })).json();
    const other = (await admin.post("/teams", { name: "Other", managerId: null })).json();
    const person = { fullName: "Ravi Paul", jobTitle: "Welder", phone: "+91 98765 43210", teamId: mine.id, defaultPassword: DEFAULT };
    const created = await manager.post("/employees", person);
    expect(created.json()).toMatchObject({ employeeCode: expect.stringMatching(/^EMP\d{5}$/), role: { key: "employee" }, team: { name: "Mine" }, mustChangePassword: true });
    expect((await manager.get("/employees")).json().items.map((p: { fullName: string }) => p.fullName)).toEqual(["Ravi Paul"]);
    await t.signedIn(created.json().employeeCode, DEFAULT);
    const shift = (await admin.get("/shifts")).json().items[0];
    const refused = await Promise.all([
      { ...person, teamId: other.id }, { ...person, teamId: undefined }, { ...person, roleId: org.roleIds.manager }, { ...person, roleId: org.roleIds.admin }, { ...person, shiftId: shift.id }, { ...person, managesTeamIds: [mine.id] },
    ].map((body) => manager.post("/employees", body)));
    expect(refused.map(codeOf)).toEqual(["NOT_FOUND", "TEAM_REQUIRED", "FORBIDDEN", "FORBIDDEN", "FORBIDDEN", "FORBIDDEN"]);
    await admin.patch(`/teams/${mine.id}`, { name: "Mine", managerId: null });
    expect(codeOf(await manager.post("/employees", person))).toBe("NOT_FOUND");
    expect(codeOf(await (await t.signedIn(org.employee.code)).post("/employees", person))).toBe("FORBIDDEN");
  });
  it("resets a password and signs the person out everywhere", async () => {
    const org = await t.organization();
    const [admin, employee] = [await t.signedIn(org.admin.code), await t.signedIn(org.employee.code)];
    expect((await admin.post(`/employees/${org.employee.employeeId}/reset-password`, { defaultPassword: DEFAULT })).json().mustChangePassword).toBe(true);
    expect((await employee.get("/auth/me")).statusCode).toBe(401);
    expect((await t.client("10.2.2.2").login(org.employee.code, PASSWORD)).statusCode).toBe(401);
    expect((await t.client("10.2.2.3").login(org.employee.code, DEFAULT)).statusCode).toBe(204);
  });
  it("ends access the moment an account is deactivated", async () => {
    const org = await t.organization();
    const [admin, employee] = [await t.signedIn(org.admin.code), await t.signedIn(org.employee.code)];
    await admin.post(`/employees/${org.employee.employeeId}/status`, { status: "deactivated" });
    expect((await employee.get("/auth/me")).statusCode).toBe(401);
    expect((await employee.post("/auth/refresh")).statusCode).toBe(401);
    expect((await t.client().login(org.employee.code)).statusCode).toBe(401);
    await admin.post(`/employees/${org.employee.employeeId}/status`, { status: "active" });
    expect((await t.client().login(org.employee.code)).statusCode).toBe(204);
  });
  it("pages and searches, treating wildcards as text", async () => {
    const org = await t.organization();
    const admin = await t.signedIn(org.admin.code);
    const seen: string[] = [];
    for (let cursor: string | null = ""; cursor !== null;) {
      const page: { items: { employeeCode: string }[]; nextCursor: string | null } = (await admin.get(`/employees?limit=2${cursor ? `&cursor=${cursor}` : ""}`)).json();
      seen.push(...page.items.map((i) => i.employeeCode));
      cursor = page.nextCursor;
    }
    expect(seen).toEqual([org.admin.code, org.employee.code, org.manager.code]);
    expect((await admin.get("/employees?search=%25")).json().items).toEqual([]);
  });
});

describe("panels stay separate", () => {
  it("keeps managers and employees out of admin functions", async () => {
    const org = await t.organization();
    for (const role of ["manager", "employee"] as const) {
      const c = await t.signedIn(org[role].code);
      const id = org.admin.employeeId;
      const answers = await Promise.all([
        c.get("/employees"), c.get(`/employees/${id}`), c.get("/roles"), c.get("/teams"), c.post("/employees", { fullName: "Nope", roleId: org.roleIds.admin, defaultPassword: DEFAULT }),
        c.patch(`/employees/${id}`, { fullName: "Nope" }), c.post(`/employees/${id}/reset-password`, { defaultPassword: DEFAULT }), c.post(`/employees/${id}/status`, { status: "deactivated" }),
        c.post("/teams", { name: "Nope", managerId: null }),
      ]);
      // Managers may look up people, but only on their own teams, and an admin never is.
      const [list, ...rest] = answers;
      if (role === "manager") expect(list!.json().items).toEqual([]);
      else expect(codeOf(list!)).toBe("FORBIDDEN");
      expect(rest.map(codeOf)).toEqual([...(role === "manager" ? ["NOT_FOUND"] : ["FORBIDDEN"]), "FORBIDDEN", "FORBIDDEN", "FORBIDDEN", ...(role === "manager" ? ["NOT_FOUND"] : ["FORBIDDEN"]), "FORBIDDEN", "FORBIDDEN", "FORBIDDEN"]);
    }
    expect(codeOf(await (await t.signedIn(org.employee.code)).get("/manager/team"))).toBe("FORBIDDEN");
  });
  it("requires sign-in everywhere except the open routes", async () => {
    const c = t.client();
    for (const path of ["/auth/me", "/employees", "/roles", "/teams", "/manager/team"]) expect((await c.get(path)).statusCode).toBe(401);
    expect((await c.get("/health/ready")).statusCode).toBe(200);
  });
  it("shows a manager only their own team", async () => {
    const org = await t.organization();
    const [admin, manager] = [await t.signedIn(org.admin.code), await t.signedIn(org.manager.code)];
    const mine = (await admin.post("/teams", { name: "Mine", managerId: org.manager.employeeId })).json();
    const other = (await admin.post("/teams", { name: "Other", managerId: null })).json();
    const outsider = await org.add("employee", `${org.employee.code}-2`);
    await admin.patch(`/employees/${org.employee.employeeId}`, { teamId: mine.id });
    await admin.patch(`/employees/${outsider.employeeId}`, { teamId: other.id });
    const names = async () => (await manager.get("/manager/team")).json().teams.map((x: { name: string; members: { employeeCode: string }[] }) => [x.name, x.members.map((m) => m.employeeCode)]);
    expect(await names()).toEqual([["Mine", [org.employee.code]]]);
    await admin.patch(`/employees/${org.employee.employeeId}`, { teamId: other.id });
    expect(await names()).toEqual([["Mine", []]]);
    expect(codeOf(await admin.post("/teams", { name: "mine", managerId: null }))).toBe("TEAM_NAME_TAKEN");
    expect(codeOf(await admin.post("/teams", { name: "Third", managerId: org.employee.employeeId }))).toBe("NOT_A_MANAGER");
  });
  it("treats another organization's records as if they did not exist", async () => {
    const [a, b] = [await t.organization(), await t.organization()];
    const admin = await t.signedIn(a.admin.code);
    const team = (await (await t.signedIn(b.admin.code)).post("/teams", { name: "Theirs", managerId: null })).json();
    const answers = await Promise.all([
      admin.get(`/employees/${b.employee.employeeId}`), admin.patch(`/employees/${b.employee.employeeId}`, { fullName: "Taken" }),
      admin.post(`/employees/${b.employee.employeeId}/reset-password`, { defaultPassword: DEFAULT }), admin.patch(`/teams/${team.id}`, { name: "Taken", managerId: null }),
      admin.patch(`/employees/${a.employee.employeeId}`, { teamId: team.id }), admin.post("/employees", { fullName: "Spy", roleId: b.roleIds.employee, defaultPassword: DEFAULT }),
    ]);
    expect(answers.map(codeOf)).toEqual(Array(6).fill("NOT_FOUND"));
    expect((await admin.get("/employees?limit=100")).json().items).toHaveLength(3);
  });
});

describe("safeguards", () => {
  it("keeps password hashes out of error logs", async () => {
    const org = await t.organization();
    const failure = await insertPerson(t.db, { organizationId: org.organizationId, roleId: org.roleIds.employee!, employeeCode: org.employee.code, fullName: "Copy", passwordHash: "SECRET-HASH", joinedOn: "2026-01-01" }).catch((e: unknown) => e);
    expect(String(failure)).toContain("SECRET-HASH");
    expect(JSON.stringify(loggable(failure))).not.toContain("SECRET-HASH");
    expect(loggable(failure)).toMatchObject({ constraint: "users_employee_code_key" });
  });
  it("never lets a company have a second admin", async () => {
    const org = await t.organization();
    const spare = await org.add("admin", `${org.admin.code}-OLD`);
    const admin = await t.signedIn(org.admin.code);
    expect(codeOf(await admin.post("/employees", { fullName: "Second Admin", roleId: org.roleIds.admin, defaultPassword: DEFAULT }))).toBe("ONE_ADMIN");
    for (const { employeeId } of [org.manager, org.employee]) expect(codeOf(await admin.patch(`/employees/${employeeId}`, { roleId: org.roleIds.admin }))).toBe("ONE_ADMIN");
    expect((await admin.post(`/employees/${spare.employeeId}/status`, { status: "deactivated" })).statusCode).toBe(200);
    expect(codeOf(await admin.post(`/employees/${spare.employeeId}/status`, { status: "active" }))).toBe("ONE_ADMIN");
  });
  it("always leaves an active admin", async () => {
    const org = await t.organization();
    const second = await org.add("admin", `${org.admin.code}-2`);
    const [one, two] = [await t.signedIn(org.admin.code), await t.signedIn(second.code)];
    expect(codeOf(await one.post(`/employees/${org.admin.employeeId}/status`, { status: "deactivated" }))).toBe("OWN_ACCOUNT");
    expect(codeOf(await one.patch(`/employees/${org.admin.employeeId}`, { roleId: org.roleIds.employee }))).toBe("OWN_ROLE");
    const race = await Promise.all([one.post(`/employees/${second.employeeId}/status`, { status: "deactivated" }), two.post(`/employees/${org.admin.employeeId}/status`, { status: "deactivated" })]);
    expect(race.filter((r) => r.statusCode === 200)).toHaveLength(1);
  });
  it("stops someone with fewer rights from creating or taking over an admin", async () => {
    const org = await t.organization();
    const [hr] = await t.db.insert(roles).values({ organizationId: org.organizationId, key: "hr", name: "HR", panel: "admin" }).returning();
    await t.db.insert(rolePermissions).values(["employees.read", "employees.manage", "attendance.create", "attendance.read.self", "leave.request"].map((permissionKey) => ({ roleId: hr!.id, permissionKey })));
    await t.db.update(userRoles).set({ roleId: hr!.id }).where(eq(userRoles.userId, org.manager.userId));
    const c = await t.signedIn(org.manager.code);
    expect(codeOf(await c.post("/employees", { fullName: "Backdoor", roleId: org.roleIds.admin, defaultPassword: DEFAULT }))).toBe("FORBIDDEN");
    expect(codeOf(await c.post(`/employees/${org.admin.employeeId}/reset-password`, { defaultPassword: DEFAULT }))).toBe("FORBIDDEN");
    expect((await c.post("/employees", { fullName: "Regular", roleId: org.roleIds.employee, defaultPassword: DEFAULT })).statusCode).toBe(201);
  });
  it("keeps the audit log append-only", async () => {
    const org = await t.organization();
    await t.signedIn(org.admin.code);
    await expect(t.db.execute(sql`delete from audit_logs`)).rejects.toThrow();
    await expect(t.db.execute(sql`update audit_logs set action = 'x'`)).rejects.toThrow();
  });
});
