/**
 * Gives the admin a new default password and signs them out everywhere. With one admin, nobody else can do this for them.
 * pnpm admin:reset --id ADMIN01
 */
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { and, eq, ne } from "drizzle-orm";
import { hashPassword } from "./database/bootstrap.js";
import { connect } from "./database/client.js";
import { auditLogs, employeeProfiles, roles, userRoles, users } from "./database/schema.js";
import { revokeSessions } from "./modules/auth/sessions.js";
import { employeeCode } from "./shared/fields.js";

const { values: { id } } = parseArgs({ options: { id: { type: "string" } } });
if (!id) throw new Error("Usage: pnpm admin:reset --id ADMIN01");
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const code = employeeCode.parse(id);

const password = randomBytes(12).toString("base64url");
const passwordHash = await hashPassword(password);
const { db, pool } = connect(process.env.DATABASE_URL, 1);
try {
  const found = await db.transaction(async (tx) => {
    const [admin] = await tx.select({ userId: users.id, organizationId: users.organizationId, employeeId: employeeProfiles.id }).from(users)
      .innerJoin(employeeProfiles, eq(employeeProfiles.userId, users.id)).innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(eq(users.employeeCode, code), eq(roles.panel, "admin"), ne(users.status, "deleted")));
    if (!admin) return false;
    const now = new Date();
    await tx.update(users).set({ passwordHash, mustChangePassword: true, updatedAt: now }).where(eq(users.id, admin.userId));
    await revokeSessions(tx, admin.userId, "password reset on the server", now);
    await tx.insert(auditLogs).values({ organizationId: admin.organizationId, actorUserId: null, action: "employee.password_reset", targetType: "employee", targetId: admin.employeeId });
    return true;
  });
  if (found) console.log(`Employee ID: ${code}\nDefault password: ${password}\nThis password is shown once and must be changed at first sign-in.`);
  else {
    console.error(`${code} is not an admin. Nothing was changed.`);
    process.exitCode = 1;
  }
} finally {
  await pool.end();
}
