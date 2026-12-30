import { createHash, randomBytes, randomUUID } from "node:crypto";
import sharp from "sharp";
import { expect } from "vitest";
import { EVENT_ORDER, type EventType } from "../src/modules/attendance/rules.js";
import type { start } from "./harness.js";

type Harness = Awaited<ReturnType<typeof start>>;
export type Org = Awaited<ReturnType<Harness["organization"]>>;
export type Client = Awaited<ReturnType<Harness["signedIn"]>>;

/** Everything needed to live through a working day in a test. */
export function workday(t: Harness) {
  /** Sets the server's clock to a time in India on Wednesday 30 December, or another date. */
  const setClock = (time: string, date = "2026-12-30") => { t.clock.now = new Date(`${date}T${time.length === 5 ? `${time}:00` : time}+05:30`); };
  const photo = (width = 320, height = 240, format: "webp" | "jpeg" = "webp") =>
    sharp({ create: { width, height, channels: 3, background: `#${randomBytes(3).toString("hex")}`, noise: { type: "gaussian", mean: 120, sigma: 20 } } })[format]({ quality: 60 }).toBuffer();
  const claimFor = (event: EventType, bytes: Buffer, contentType = "image/webp") => ({ event, bytes: bytes.length, contentType, sha256: createHash("sha256").update(bytes).digest("hex") });
  const open = (c: Client, claim: object, key: string = randomUUID()) => c.send("POST", "/attendance/uploads", claim, { "idempotency-key": key });
  const put = (url: string, body: Buffer, type = "image/webp") => fetch(url, { method: "PUT", body: new Uint8Array(body), headers: { "content-type": type } });

  async function record(c: Client, event: EventType) {
    const bytes = await photo();
    const session = await open(c, claimFor(event, bytes));
    if (session.statusCode !== 200) return session;
    expect((await put(session.json().uploadUrl, bytes)).status).toBe(200);
    return c.post(`/attendance/uploads/${session.json().sessionId}/finalize`);
  }
  /** Access tokens last ten minutes, so a client that lives through a day renews first. */
  const renew = (c: Client) => c.post("/auth/refresh");
  async function workDay(c: Client, times = ["10:00", "13:30", "14:00", "18:30"], date?: string) {
    for (const [i, time] of times.entries()) {
      setClock(time, date);
      await renew(c);
      expect((await record(c, EVENT_ORDER[i]!)).statusCode).toBe(200);
    }
  }
  async function team(org: Org) {
    const admin = await t.signedIn(org.admin.code);
    const { id } = (await admin.post("/teams", { name: "Team", managerId: org.manager.employeeId })).json();
    await admin.patch(`/employees/${org.employee.employeeId}`, { teamId: id });
    return admin;
  }
  async function ready(org: Org, role: "employee" | "manager" = "employee") {
    const c = await t.signedIn(org[role].code);
    await c.post("/attendance/notice");
    return c;
  }
  return { setClock, photo, claimFor, open, put, record, renew, workDay, team, ready };
}
