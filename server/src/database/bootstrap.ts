import { employeeProfiles, leaveTypes, organizations, permissions, rolePermissions, roles, shifts, userRoles, users } from "./schema.js";
import type { Executor } from "./client.js";
import { hashPassword } from "../shared/passwords.js";
import { PERMISSIONS, SYSTEM_ROLES } from "../shared/permissions.js";

/** Creates an organization with its system roles. */
export async function createOrganization(db: Executor, name: string, timeZone = "Asia/Kolkata") {
  await db.insert(permissions).values(Object.entries(PERMISSIONS).map(([key, description]) => ({ key, description }))).onConflictDoNothing();
  const [organization] = await db.insert(organizations).values({ name, timeZone }).returning();
  await db.insert(shifts).values({ organizationId: organization!.id, name: "General", startTime: "10:00", endTime: "18:30", workingDays: [1, 2, 3, 4, 5, 6], isDefault: true });
  await db.insert(leaveTypes).values([
    { organizationId: organization!.id, name: "Casual leave", paid: true, yearlyDays: 12 },
    { organizationId: organization!.id, name: "Sick leave", paid: true, yearlyDays: 12 },
    { organizationId: organization!.id, name: "Unpaid leave", paid: false, yearlyDays: null },
  ]);
  const roleIds: Record<string, string> = {};
  for (const { permissions: granted, ...role } of SYSTEM_ROLES) {
    const [row] = await db.insert(roles).values({ ...role, organizationId: organization!.id }).returning({ id: roles.id });
    roleIds[role.key] = row!.id;
    await db.insert(rolePermissions).values(granted.map((permissionKey) => ({ roleId: row!.id, permissionKey })));
  }
  return { organizationId: organization!.id, roleIds };
}

export type NewPerson = {
  organizationId: string; roleId: string; employeeCode: string; fullName: string; jobTitle?: string | null;
  passwordHash: string; mustChangePassword?: boolean; joinedOn: string;
};

export async function insertPerson(db: Executor, person: NewPerson) {
  const { organizationId } = person;
  const [user] = await db.insert(users).values({
    organizationId, employeeCode: person.employeeCode, passwordHash: person.passwordHash, mustChangePassword: person.mustChangePassword ?? true,
  }).returning({ id: users.id });
  const [profile] = await db.insert(employeeProfiles).values({
    organizationId, userId: user!.id, fullName: person.fullName, jobTitle: person.jobTitle ?? null, joinedOn: person.joinedOn,
  }).returning({ id: employeeProfiles.id });
  await db.insert(userRoles).values({ organizationId, userId: user!.id, roleId: person.roleId });
  return { userId: user!.id, employeeId: profile!.id };
}

export { hashPassword };
