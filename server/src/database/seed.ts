/** Local sample accounts. Run with pnpm db:seed. */
import { loadConfig } from "../config/env.js";
import { dateIn } from "../shared/dates.js";
import { createOrganization, hashPassword, insertPerson } from "./bootstrap.js";
import { connect } from "./client.js";
import { organizations, teamMemberships, teams } from "./schema.js";

/** Invented for local development; the seed refuses to run in production. */
const LOCAL_PASSWORD = "sample-pass-2026";

const config = loadConfig();
if (config.NODE_ENV === "production") throw new Error("The sample seed must never run in production.");
const { db, pool } = connect(config.DATABASE_URL, 2);

const PEOPLE = [
  { employeeCode: "ADMIN01", fullName: "Kavya Rao", jobTitle: "Operations", role: "admin" },
  { employeeCode: "MGR001", fullName: "Arjun Nair", jobTitle: "Engineering manager", role: "manager" },
  { employeeCode: "MGR002", fullName: "Leela Menon", jobTitle: "Design manager", role: "manager" },
  { employeeCode: "EMP001", fullName: "Asha Sen", jobTitle: "Designer", role: "employee", team: "Design" },
  { employeeCode: "EMP002", fullName: "Dev Malhotra", jobTitle: "Frontend developer", role: "employee", team: "Engineering" },
  { employeeCode: "EMP003", fullName: "Meera Iyer", jobTitle: "Backend developer", role: "employee", team: "Engineering" },
  // Still on the default password, to show the first sign-in.
  { employeeCode: "EMP004", fullName: "Ravi Kulkarni", jobTitle: "Quality analyst", role: "employee", team: "Engineering", firstSignIn: true },
];

try {
  if ((await db.select({ id: organizations.id }).from(organizations).limit(1)).length > 0) {
    console.log("Already seeded, nothing changed.");
  } else {
    const passwordHash = await hashPassword(LOCAL_PASSWORD);
    const joinedOn = dateIn("Asia/Kolkata");
    await db.transaction(async (tx) => {
      const { organizationId, roleIds } = await createOrganization(tx, "Sandhya Enterprise");
      const ids: Record<string, string> = {};
      for (const { role, team: _team, firstSignIn, ...person } of PEOPLE) {
        const { employeeId } = await insertPerson(tx, { ...person, organizationId, roleId: roleIds[role]!, passwordHash, joinedOn, mustChangePassword: firstSignIn ?? false });
        ids[person.employeeCode] = employeeId;
      }
      for (const [name, manager] of [["Engineering", "MGR001"], ["Design", "MGR002"]] as const) {
        const [team] = await tx.insert(teams).values({ organizationId, name }).returning({ id: teams.id });
        const row = { organizationId, teamId: team!.id, validFrom: joinedOn };
        await tx.insert(teamMemberships).values([
          { ...row, employeeId: ids[manager]!, kind: "manager" },
          ...PEOPLE.filter((p) => p.team === name).map((p) => ({ ...row, employeeId: ids[p.employeeCode]!, kind: "member" as const })),
        ]);
      }
    });
    console.log("Seeded. Employee IDs and the shared local password are in src/database/seed.ts.");
  }
} finally {
  await pool.end();
}
