/**
 * Changes the company's name, as printed on payout bills and attendance reports.
 * pnpm company:name --name "Company name"
 */
import { parseArgs } from "node:util";
import { eq } from "drizzle-orm";
import { connect } from "./database/client.js";
import { auditLogs, organizations } from "./database/schema.js";

const { values } = parseArgs({ options: { name: { type: "string" } } });
const name = values.name?.trim();
if (!name || name.length > 120) throw new Error('Usage: pnpm company:name --name "Company name" (at most 120 letters)');
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");

const { db, pool } = connect(process.env.DATABASE_URL, 1);
try {
  const before = await db.transaction(async (tx) => {
    const found = await tx.select({ id: organizations.id, name: organizations.name }).from(organizations).for("update");
    const [company] = found;
    if (!company || found.length > 1) throw new Error(company ? "There is more than one company here. Nothing was changed." : "There is no company yet. Create it with: pnpm admin:create");
    await tx.update(organizations).set({ name }).where(eq(organizations.id, company.id));
    await tx.insert(auditLogs).values({ organizationId: company.id, actorUserId: null, action: "company.renamed", targetType: "organization", targetId: company.id, details: { name } });
    return company.name;
  });
  console.log(`Company name changed from ${before} to ${name}.`);
} finally {
  await pool.end();
}
