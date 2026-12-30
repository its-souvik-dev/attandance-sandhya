import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authenticationSessions } from "../src/database/schema.js";
import { codeOf, PASSWORD, start } from "./harness.js";

let t: Awaited<ReturnType<typeof start>>;
beforeAll(async () => { t = await start(); });
afterAll(() => t.stop());

describe("signing in with an employee ID", () => {
  it("accepts the ID in any letter case and names the person's own panel", async () => {
    const org = await t.organization();
    for (const role of ["admin", "manager", "employee"] as const) {
      const c = await t.signedIn(org[role].code.toLowerCase());
      expect((await c.get("/auth/me")).json()).toMatchObject({ employeeCode: org[role].code, role: { panel: role }, mustChangePassword: false });
    }
  });
  it("gives the same answer for a wrong password and an unknown ID", async () => {
    const org = await t.organization();
    const wrong = await t.client().login(org.employee.code, "not-the-password");
    const unknown = await t.client().login("NOBODY-99", "not-the-password");
    expect([wrong.statusCode, unknown.statusCode]).toEqual([401, 401]);
    expect(wrong.json().error.message).toBe(unknown.json().error.message);
  });
  it("stops guessing from one address without locking the person out elsewhere", async () => {
    const org = await t.organization();
    const attacker = t.client("10.9.9.9");
    for (let i = 0; i < 5; i++) expect((await attacker.login(org.employee.code, "guess")).statusCode).toBe(401);
    const blocked = await attacker.login(org.employee.code);
    expect(codeOf(blocked)).toBe("TOO_MANY_ATTEMPTS");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect((await t.client("10.1.1.1").login(org.employee.code)).statusCode).toBe(204);
  });
  it("keeps tokens out of reach of scripts", async () => {
    const org = await t.organization();
    const response = await t.client().login(org.employee.code);
    expect(response.cookies).toHaveLength(2);
    for (const cookie of response.cookies) expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Strict" });
    expect(response.body).toBe("");
  });
  it("refuses changes that did not come from the app", async () => {
    const org = await t.organization();
    const body = { employeeCode: org.employee.code, password: PASSWORD };
    expect(codeOf(await t.client().send("POST", "/auth/login", body, { origin: "https://evil.example" }))).toBe("BAD_ORIGIN");
    expect(codeOf(await t.client().send("POST", "/auth/login", body, { "x-requested-with": "" }))).toBe("BAD_ORIGIN");
  });
});

describe("default password", () => {
  it("opens nothing until the person chooses their own", async () => {
    const org = await t.organization();
    const fresh = await org.add("admin", `${org.admin.code}-NEW`, true);
    const c = await t.signedIn(fresh.code);
    expect((await c.get("/auth/me")).json().mustChangePassword).toBe(true);
    expect(codeOf(await c.get("/employees"))).toBe("PASSWORD_CHANGE_REQUIRED");
    expect(codeOf(await c.post("/auth/password", { currentPassword: "wrong", newPassword: "a-new-password" }))).toBe("WRONG_PASSWORD");
    expect(codeOf(await c.post("/auth/password", { currentPassword: PASSWORD, newPassword: PASSWORD }))).toBe("PASSWORD_UNCHANGED");
    expect(codeOf(await c.post("/auth/password", { currentPassword: PASSWORD, newPassword: `x-${fresh.code}-x` }))).toBe("PASSWORD_CONTAINS_ID");
    expect((await c.post("/auth/password", { currentPassword: PASSWORD, newPassword: "a-new-password" })).statusCode).toBe(204);
    expect((await c.get("/employees")).statusCode).toBe(200);
    expect((await t.client().login(fresh.code)).statusCode).toBe(401);
  });
  it("signs out other devices when the password changes", async () => {
    const org = await t.organization();
    const [here, there] = [await t.signedIn(org.employee.code), await t.signedIn(org.employee.code)];
    await here.post("/auth/password", { currentPassword: PASSWORD, newPassword: "a-new-password" });
    expect((await here.get("/auth/me")).statusCode).toBe(200);
    expect((await there.get("/auth/me")).statusCode).toBe(401);
  });
});

describe("sessions", () => {
  it("expires access after ten minutes and renews it by refreshing", async () => {
    const org = await t.organization();
    const c = await t.signedIn(org.employee.code);
    t.clock.now = new Date(t.clock.now.getTime() + 11 * 60_000);
    expect((await c.get("/auth/me")).statusCode).toBe(401);
    expect((await c.post("/auth/refresh")).statusCode).toBe(204);
    expect((await c.get("/auth/me")).statusCode).toBe(200);
  });
  it("lets two tabs refresh together, but ends the session when an old token is replayed", async () => {
    const org = await t.organization();
    const c = await t.signedIn(org.employee.code);
    const old = c.jar.get("rt")!;
    const replay = () => { const thief = t.client(); thief.jar.set("rt", old); return thief.post("/auth/refresh"); };
    const both = await Promise.all([replay(), replay()]);
    expect(both.map((r) => r.statusCode)).toEqual([204, 204]);
    t.clock.now = new Date(t.clock.now.getTime() + 60_000);
    expect((await replay()).statusCode).toBe(401);
    const [session] = await t.db.select().from(authenticationSessions).where(eq(authenticationSessions.userId, org.employee.userId));
    expect(session!.revokedReason).toBe("refresh token reused");
    expect((await c.get("/auth/me")).statusCode).toBe(401);
  });
  it("cannot be used after signing out", async () => {
    const org = await t.organization();
    const c = await t.signedIn(org.employee.code);
    const copy = new Map(c.jar);
    expect((await c.post("/auth/logout")).statusCode).toBe(204);
    const thief = t.client();
    copy.forEach((v, k) => thief.jar.set(k, v));
    expect((await thief.get("/auth/me")).statusCode).toBe(401);
    expect((await thief.post("/auth/refresh")).statusCode).toBe(401);
  });
});
