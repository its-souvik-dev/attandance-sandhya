import { and, eq, isNull } from "drizzle-orm";
import type { Transaction } from "../../database/client.js";
import { employeeProfiles, roles, teamMemberships, userRoles, users } from "../../database/schema.js";
import { invalid, notFound } from "../../shared/errors.js";
import type { Actor } from "../../types.js";

/** A team has one manager at a time, so a new one takes over from today. */
export async function setManager(tx: Transaction, actor: Actor, teamId: string, managerId: string | null, today: string) {
  if (managerId) {
    const [person] = await tx.select({ panel: roles.panel, status: users.status }).from(employeeProfiles)
      .innerJoin(users, eq(users.id, employeeProfiles.userId)).innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(eq(employeeProfiles.id, managerId), eq(employeeProfiles.organizationId, actor.organizationId)));
    if (!person) throw notFound("Manager");
    if (person.panel !== "manager" || person.status !== "active") throw invalid("NOT_A_MANAGER", "Choose an active person with the Manager role.");
  }
  const open = and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.kind, "manager"), isNull(teamMemberships.validTo));
  const [current] = await tx.select({ employeeId: teamMemberships.employeeId }).from(teamMemberships).where(open);
  if ((current?.employeeId ?? null) === managerId) return;
  await tx.update(teamMemberships).set({ validTo: today }).where(open);
  if (managerId) await tx.insert(teamMemberships).values({ organizationId: actor.organizationId, teamId, employeeId: managerId, kind: "manager", validFrom: today });
}
