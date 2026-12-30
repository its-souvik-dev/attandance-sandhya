import { randomBytes } from "node:crypto";
import type { LightMyRequestResponse } from "fastify";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { createOrganization, hashPassword, insertPerson } from "../src/database/bootstrap.js";
import { connect } from "../src/database/client.js";
import { createStorage } from "../src/shared/storage.js";
import { TEST_STORAGE, TEST_URL } from "./database.js";

export const PASSWORD = "correct-horse-battery";
export const ORIGIN = "http://localhost:3000";
const passwordHash = await hashPassword(PASSWORD);
let counter = 0;
/** Employee IDs are unique everywhere, so each test file gets its own prefix. */
const prefix = `T${randomBytes(3).toString("hex").toUpperCase()}`;

export async function start() {
  const { db, pool } = connect(TEST_URL);
  const clock = { now: new Date("2026-12-30T06:00:00Z") };
  const config = loadConfig({ NODE_ENV: "test", LOG_LEVEL: "silent", DATABASE_URL: TEST_URL, JWT_SECRET: "t".repeat(40), FRONTEND_ORIGIN: ORIGIN, ...TEST_STORAGE });
  const storage = createStorage(config);
  await storage.setUp(ORIGIN);
  const app = await buildApp({ config, db, storage, now: () => clock.now });

  /** A fresh organization with one person per role, so tests never share rows. */
  async function organization() {
    const n = ++counter;
    const { organizationId, roleIds } = await createOrganization(db, `Org ${n}`);
    const add = async (role: "admin" | "manager" | "employee", code: string, mustChangePassword = false) => ({
      code, ...(await insertPerson(db, { organizationId, roleId: roleIds[role]!, employeeCode: code, fullName: `${code} Person`, passwordHash, joinedOn: "2026-01-01", mustChangePassword })),
    });
    return {
      organizationId, roleIds, add,
      admin: await add("admin", `${prefix}-${n}-ADMIN`), manager: await add("manager", `${prefix}-${n}-MGR`), employee: await add("employee", `${prefix}-${n}-EMP`),
    };
  }

  function client(ip = "10.0.0.1") {
    const jar = new Map<string, string>();
    const send = async (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, payload?: object, headers: Record<string, string> = {}): Promise<LightMyRequestResponse> => {
      const response = await app.inject({
        method, url: `/api/v1${path}`, payload, remoteAddress: ip,
        headers: { origin: ORIGIN, "x-requested-with": "attendance", cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...headers },
      });
      for (const c of response.cookies) if (c.value) jar.set(c.name, c.value); else jar.delete(c.name);
      return response;
    };
    return {
      jar, get: (path: string) => send("GET", path), send,
      post: (path: string, body?: object) => send("POST", path, body), patch: (path: string, body: object) => send("PATCH", path, body),
      login: (employeeCode: string, password = PASSWORD) => send("POST", "/auth/login", { employeeCode, password }),
    };
  }
  const signedIn = async (code: string, password = PASSWORD) => {
    const c = client();
    const response = await c.login(code, password);
    if (response.statusCode !== 204) throw new Error(`sign-in failed: ${response.body}`);
    return c;
  };
  return { app, db, storage, clock, organization, client, signedIn, stop: async () => { await app.close(); storage.close(); await pool.end(); } };
}

export const codeOf = (response: LightMyRequestResponse) => response.json().error?.code as string;
