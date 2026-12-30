/**
 * Creates the company and its only admin. Everyone else is added from the admin panel. Refuses if a company is already there.
 * pnpm admin:create --company "Company name" --id ADMIN01 --name "Full Name" [--time-zone Asia/Kolkata]
 */
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { createOrganization, hashPassword, insertPerson } from "./database/bootstrap.js";
import { connect } from "./database/client.js";
import { organizations } from "./database/schema.js";
import { dateIn } from "./shared/dates.js";
import { violatedConstraint } from "./shared/errors.js";
import { employeeCode } from "./shared/fields.js";

const { values } = parseArgs({ options: { company: { type: "string" }, id: { type: "string" }, name: { type: "string" }, "time-zone": { type: "string", default: "Asia/Kolkata" } } });
const { company, id, name, "time-zone": timeZone } = values;
if (!company || !id || !name) throw new Error('Usage: pnpm admin:create --company "Company name" --id ADMIN01 --name "Full Name"');
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const code = employeeCode.parse(id);
const joinedOn = dateIn(timeZone);

const password = randomBytes(12).toString("base64url");
const passwordHash = await hashPassword(password);
const { db, pool } = connect(process.env.DATABASE_URL, 1);
try {
  const [existing] = await db.select({ name: organizations.name }).from(organizations).limit(1);
  if (existing) throw new Error(`${existing.name} already has its admin, and there can be only one. For a new password use: pnpm admin:reset --id THEIR_ID`);
  await db.transaction(async (tx) => {
    const { organizationId, roleIds } = await createOrganization(tx, company, timeZone);
    await insertPerson(tx, { organizationId, roleId: roleIds.admin!, employeeCode: code, fullName: name, passwordHash, joinedOn });
  });
  console.log(`Created ${company}.\nEmployee ID: ${code}\nDefault password: ${password}\nThis password is shown once and must be changed at first sign-in.`);
} catch (error) {
  if (violatedConstraint(error) !== "users_employee_code_key") throw error;
  console.error(`Employee ID ${code} is already in use. Nothing was created.`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
