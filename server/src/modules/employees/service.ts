import { randomInt } from "node:crypto";
import { and, asc, eq, gt, gte, ilike, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { insertPerson } from "../../database/bootstrap.js";
import type { Database, Executor, Transaction } from "../../database/client.js";
import {
  attendanceDays, employeeProfiles, leaveRequests, organizations, rolePermissions, roles, shiftAssignments, shifts, teamMemberships, teams, userRoles, users,
} from "../../database/schema.js";
import { audit } from "../../shared/audit.js";
import { dateIn } from "../../shared/dates.js";
import { conflict, forbidden, invalid, notFound, violatedConstraint } from "../../shared/errors.js";
import { isUuid } from "../../shared/fields.js";
import { hashPassword } from "../../shared/passwords.js";
import type { Panel, Permission } from "../../shared/permissions.js";
import type { Actor } from "../../types.js";
import { onMyTeams } from "../attendance/days.js";
import { revokeSessions } from "../auth/sessions.js";
import { setManager } from "../teams/manager.js";

const columns = {
  id: employeeProfiles.id, userId: users.id, employeeCode: users.employeeCode, fullName: employeeProfiles.fullName, jobTitle: employeeProfiles.jobTitle,
  joinedOn: employeeProfiles.joinedOn, phone: employeeProfiles.phone, status: sql<"active" | "deactivated">`${users.status}`, mustChangePassword: users.mustChangePassword,
  role: { id: roles.id, key: roles.key, name: roles.name, panel: roles.panel }, team: { id: teams.id, name: teams.name }, shift: { id: shifts.id, name: shifts.name },
  email: employeeProfiles.email, dateOfBirth: employeeProfiles.dateOfBirth, address: employeeProfiles.address,
  emergencyName: employeeProfiles.emergencyName, emergencyPhone: employeeProfiles.emergencyPhone,
};

/** What each person's recorded days add up to since a date. */
async function totalsSince(db: Executor, employeeIds: string[], from: string) {
  const rows = employeeIds.length === 0 ? [] : await db.select({
    employeeId: attendanceDays.employeeId, daysWorked: sql<number>`count(*)::int`,
    daysWaiting: sql<number>`(count(*) filter (where ${attendanceDays.approval} in ('PENDING', 'CLARIFICATION')))::int`, foodCost: sql<number>`coalesce(sum(${attendanceDays.foodCost}), 0)::float8`,
  }).from(attendanceDays).where(and(inArray(attendanceDays.employeeId, employeeIds), gte(attendanceDays.workDate, from), ne(attendanceDays.progress, "NOT_STARTED"))).groupBy(attendanceDays.employeeId);
  return (id: string) => rows.find((row) => row.employeeId === id) ?? { daysWorked: 0, daysWaiting: 0, foodCost: 0 };
}

/** The only way this module reads people: always inside one organization, and never someone deleted. */
const people = (db: Executor, organizationId: string, ...where: (SQL | undefined)[]) =>
  db.select(columns).from(employeeProfiles)
    .innerJoin(users, eq(users.id, employeeProfiles.userId))
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .leftJoin(teamMemberships, and(eq(teamMemberships.employeeId, employeeProfiles.id), eq(teamMemberships.kind, "member"), isNull(teamMemberships.validTo)))
    .leftJoin(teams, eq(teams.id, teamMemberships.teamId))
    .leftJoin(shiftAssignments, and(eq(shiftAssignments.employeeId, employeeProfiles.id), isNull(shiftAssignments.validTo)))
    .leftJoin(shifts, eq(shifts.id, shiftAssignments.shiftId))
    .where(and(eq(employeeProfiles.organizationId, organizationId), ne(users.status, "deleted"), ...where));

/** Admins see everyone, managers the people on their teams today. */
const visibleTo = (db: Executor, actor: Actor, now: Date) => (actor.permissions.has("employees.read") ? undefined : onMyTeams(db, actor, dateIn(actor.timeZone, now)));

export const getVisiblePerson = (db: Executor, actor: Actor, id: string, now: Date) => getPerson(db, actor.organizationId, id, visibleTo(db, actor, now));

export async function getPerson(db: Executor, organizationId: string, id: string, scope?: SQL) {
  const [person] = await people(db, organizationId, eq(employeeProfiles.id, id), scope);
  if (!person) throw notFound("Employee");
  return person;
}

type ListQuery = { search?: string; panel?: Panel; status?: "active" | "deactivated"; cursor?: string; limit: number };

export async function listPeople(db: Database, actor: Actor, query: ListQuery, now: Date) {
  const term = query.search ? `%${query.search.replace(/[\\%_]/g, "\\$&")}%` : null;
  let after: SQL | undefined;
  if (query.cursor) {
    const [name, id] = Buffer.from(query.cursor, "base64url").toString().split("\u0000");
    if (!name || !id || !isUuid(id)) throw invalid("BAD_CURSOR", "That page link is not valid.");
    after = or(gt(employeeProfiles.fullName, name), and(eq(employeeProfiles.fullName, name), gt(employeeProfiles.id, id)));
  }
  const rows = await people(
    db, actor.organizationId, visibleTo(db, actor, now), after,
    term ? or(ilike(employeeProfiles.fullName, term), ilike(users.employeeCode, term), ilike(employeeProfiles.phone, term)) : undefined,
    query.panel ? eq(roles.panel, query.panel) : undefined,
    query.status ? eq(users.status, query.status) : undefined,
  ).orderBy(asc(employeeProfiles.fullName), asc(employeeProfiles.id)).limit(query.limit + 1);
  const page = rows.slice(0, query.limit);
  const totals = await totalsSince(db, page.map((row) => row.id), `${dateIn(actor.timeZone, now).slice(0, 7)}-01`);
  const items = page.map((row) => ({ ...row, ...totals(row.id) }));
  const last = items.at(-1);
  return { items, nextCursor: rows.length > query.limit && last ? Buffer.from(`${last.fullName}\u0000${last.id}`).toString("base64url") : null };
}

const PREFIX = { manager: "MGR", employee: "EMP" };
/** Random, so an ID says nothing about how many people there are or who joined when. */
const newCode = (panel: keyof typeof PREFIX) => `${PREFIX[panel]}${randomInt(10_000, 100_000)}`;
const CODE_TRIES = 10;

/** There is always one active admin, see requireRemainingAdmin, so any other would be a second. */
const onlyOneAdmin = () => conflict("ONE_ADMIN", "There can be only one admin.");

/** Nobody can hand out, or take over, an account more powerful than their own. */
async function requireAuthorityOver(db: Executor, actor: Actor, roleId: string) {
  const rows = await db.select({ panel: roles.panel, permission: rolePermissions.permissionKey }).from(roles)
    .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .where(and(eq(roles.id, roleId), eq(roles.organizationId, actor.organizationId)));
  if (!rows[0]) throw notFound("Role");
  if (rows.some((r) => r.permission && !actor.permissions.has(r.permission as Permission))) throw forbidden();
  return rows[0].panel;
}

async function assignTeam(tx: Transaction, actor: Actor, employeeId: string, teamId: string | null, today: string) {
  if (teamId) {
    const [team] = await tx.select({ id: teams.id }).from(teams).where(and(eq(teams.id, teamId), eq(teams.organizationId, actor.organizationId)));
    if (!team) throw notFound("Team");
  }
  await tx.update(teamMemberships).set({ validTo: today })
    .where(and(eq(teamMemberships.employeeId, employeeId), eq(teamMemberships.kind, "member"), isNull(teamMemberships.validTo)));
  if (teamId) await tx.insert(teamMemberships).values({ organizationId: actor.organizationId, teamId, employeeId, kind: "member", validFrom: today });
}

/** Takes effect from today. A day already started keeps the shift it started under. */
async function assignShift(tx: Transaction, actor: Actor, employeeId: string, shiftId: string | null, today: string) {
  if (shiftId) {
    const [shift] = await tx.select({ id: shifts.id }).from(shifts).where(and(eq(shifts.id, shiftId), eq(shifts.organizationId, actor.organizationId)));
    if (!shift) throw notFound("Shift");
  }
  await tx.update(shiftAssignments).set({ validTo: today }).where(and(eq(shiftAssignments.employeeId, employeeId), isNull(shiftAssignments.validTo)));
  if (shiftId) await tx.insert(shiftAssignments).values({ organizationId: actor.organizationId, employeeId, shiftId, validFrom: today });
}

function requireSensibleDefault(password: string, code: string) {
  if (password.toUpperCase().includes(code)) throw invalid("PASSWORD_CONTAINS_ID", "The default password can't contain the employee ID.");
}

export type Personal = { phone?: string | null; email?: string | null; dateOfBirth?: string | null; address?: string | null; emergencyName?: string | null; emergencyPhone?: string | null };
const PERSONAL = ["phone", "email", "dateOfBirth", "address", "emergencyName", "emergencyPhone"] as const;
const NO_PERSONAL = { phone: null, email: null, dateOfBirth: null, address: null, emergencyName: null, emergencyPhone: null };

function requireSensibleDates({ joinedOn, dateOfBirth }: { joinedOn?: string; dateOfBirth?: string | null }, today: string) {
  if (joinedOn && joinedOn > today) throw invalid("JOINED_IN_FUTURE", "The joining date can't be in the future.");
  if (dateOfBirth && Number(dateOfBirth.slice(0, 4)) > Number(today.slice(0, 4)) - 14) throw invalid("TOO_YOUNG", "Check the date of birth. People have to be at least 14.");
}

export type NewEmployee = Personal & { joinedOn?: string; fullName: string; jobTitle?: string | null; roleId?: string; teamId?: string | null; shiftId?: string | null; managesTeamIds?: string[]; defaultPassword: string };

/** Someone who only leads teams adds employees, to a team they lead today. Role, shift and who leads what stay with admins. */
async function requireOwnTeam(db: Executor, actor: Actor, input: NewEmployee) {
  if (input.roleId || input.shiftId || input.managesTeamIds) throw forbidden();
  if (!input.teamId) throw invalid("TEAM_REQUIRED", "Choose which of your teams they join.");
  const [mine] = await db.select({ id: teamMemberships.id }).from(teamMemberships)
    .where(and(eq(teamMemberships.organizationId, actor.organizationId), eq(teamMemberships.teamId, input.teamId), eq(teamMemberships.employeeId, actor.employeeId), eq(teamMemberships.kind, "manager"), isNull(teamMemberships.validTo)));
  if (!mine) throw notFound("Team");
}

async function employeeRole(db: Executor, organizationId: string) {
  const [role] = await db.select({ id: roles.id }).from(roles).where(and(eq(roles.organizationId, organizationId), eq(roles.key, "employee")));
  if (!role) throw notFound("Role");
  return role.id;
}

export async function createPerson(db: Database, request: FastifyRequest, actor: Actor, input: NewEmployee, now: Date) {
  if (!actor.permissions.has("employees.manage")) await requireOwnTeam(db, actor, input);
  const roleId = input.roleId ?? (await employeeRole(db, actor.organizationId));
  const panel = await requireAuthorityOver(db, actor, roleId);
  if (panel === "admin") throw onlyOneAdmin();
  if (input.managesTeamIds?.length && panel !== "manager") throw invalid("NOT_A_MANAGER", "Only someone with the Manager role can manage teams.");
  const today = dateIn(actor.timeZone, now);
  requireSensibleDates(input, today);
  const passwordHash = await hashPassword(input.defaultPassword);
  const attempt = () => db.transaction(async (tx) => {
    const code = newCode(panel);
    const { employeeId } = await insertPerson(tx, {
      organizationId: actor.organizationId, roleId, employeeCode: code, fullName: input.fullName, jobTitle: input.jobTitle, passwordHash, joinedOn: input.joinedOn ?? today,
    });
    const { phone = null, email = null, dateOfBirth = null, address = null, emergencyName = null, emergencyPhone = null } = input;
    await tx.update(employeeProfiles).set({ phone, email, dateOfBirth, address, emergencyName, emergencyPhone }).where(eq(employeeProfiles.id, employeeId));
    if (input.teamId) await assignTeam(tx, actor, employeeId, input.teamId, today);
    if (input.shiftId) await assignShift(tx, actor, employeeId, input.shiftId, today);
    await audit(tx, request, {
      organizationId: actor.organizationId, actorUserId: actor.userId, action: "employee.created", targetType: "employee", targetId: employeeId,
      details: { employeeCode: code },
    });
    for (const teamId of new Set(input.managesTeamIds)) {
      const [team] = await tx.select({ name: teams.name }).from(teams).where(and(eq(teams.id, teamId), eq(teams.organizationId, actor.organizationId))).for("update");
      if (!team) throw notFound("Team");
      await setManager(tx, actor, teamId, employeeId, today);
      await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: "team.updated", targetType: "team", targetId: teamId, details: { name: team.name, managerId: employeeId } });
    }
    return getPerson(tx, actor.organizationId, employeeId);
  });
  // The database refuses an ID that is already someone's, even at the same moment. Then a new one is drawn.
  for (let tries = 1; ; tries++) {
    try {
      return await attempt();
    } catch (error) {
      if (violatedConstraint(error) !== "users_employee_code_key") throw error;
      if (tries === CODE_TRIES) throw conflict("NO_FREE_ID", "No free employee ID was found. Try again.");
    }
  }
}

/** Serializes changes to who is an admin, then checks that one would remain. */
async function requireRemainingAdmin(tx: Transaction, organizationId: string) {
  const [row] = await tx.select({ count: sql<number>`count(*)::int` }).from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id)).innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(users.organizationId, organizationId), eq(users.status, "active"), eq(roles.panel, "admin")));
  if (!row?.count) throw conflict("LAST_ADMIN", "At least one active admin has to remain.");
}

async function lockPerson(tx: Transaction, actor: Actor, id: string, now: Date) {
  await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, actor.organizationId)).for("update");
  const person = await getVisiblePerson(tx, actor, id, now);
  await requireAuthorityOver(tx, actor, person.role.id);
  return person;
}

async function changePerson(db: Database, actor: Actor, id: string, now: Date, change: (tx: Transaction, person: Awaited<ReturnType<typeof getPerson>>) => Promise<void>) {
  return db.transaction(async (tx) => {
    const person = await lockPerson(tx, actor, id, now);
    await change(tx, person);
    await requireRemainingAdmin(tx, actor.organizationId);
    return getPerson(tx, actor.organizationId, id);
  });
}

export type EmployeeChange = Personal & { fullName?: string; jobTitle?: string | null; joinedOn?: string; roleId?: string; teamId?: string | null; shiftId?: string | null };
/** What a manager may change for the people on their teams. The rest decides access, hours or money. */
const TEAM_FIELDS: ReadonlySet<string> = new Set(["fullName", "jobTitle", ...PERSONAL]);

export function updatePerson(db: Database, request: FastifyRequest, actor: Actor, id: string, input: EmployeeChange, now: Date) {
  if (!actor.permissions.has("employees.manage") && Object.keys(input).some((field) => !TEAM_FIELDS.has(field))) throw forbidden();
  return changePerson(db, actor, id, now, async (tx, person) => {
    const today = dateIn(actor.timeZone, now);
    requireSensibleDates(input, today);
    const { roleId, teamId, shiftId, ...profile } = input;
    if (Object.keys(profile).length > 0) await tx.update(employeeProfiles).set(profile).where(eq(employeeProfiles.id, id));
    if (roleId && roleId !== person.role.id) {
      if (person.userId === actor.userId) throw invalid("OWN_ROLE", "You can't change your own role.");
      const panel = await requireAuthorityOver(tx, actor, roleId);
      if (panel === "admin" && person.role.panel !== "admin") throw onlyOneAdmin();
      await tx.update(userRoles).set({ roleId }).where(eq(userRoles.userId, person.userId));
      if (panel !== "manager") {
        await tx.update(teamMemberships).set({ validTo: today })
          .where(and(eq(teamMemberships.employeeId, id), eq(teamMemberships.kind, "manager"), isNull(teamMemberships.validTo)));
      }
    }
    if (teamId !== undefined && teamId !== (person.team?.id ?? null)) await assignTeam(tx, actor, id, teamId, today);
    if (shiftId !== undefined && shiftId !== (person.shift?.id ?? null)) await assignShift(tx, actor, id, shiftId, today);
    const changes = changesBetween(person, await getPerson(tx, actor.organizationId, id));
    if (Object.keys(changes).length > 0) {
      await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: "employee.updated", targetType: "employee", targetId: id, details: { changes } });
    }
  });
}

type Person = Awaited<ReturnType<typeof getPerson>>;
/** Before and after, in words. The log can never be erased, so for personal details it only says that they changed. */
function changesBetween(before: Person, after: Person) {
  const plain = (p: Person) => ({ "Full name": p.fullName, "Job title": p.jobTitle, "Joined on": p.joinedOn, Role: p.role.name, Team: p.team?.name ?? null, Shift: p.shift?.name ?? null });
  const [was, is] = [plain(before), plain(after)];
  const changes: Record<string, { from: string | number | null; to: string | number | null } | null> = {};
  for (const key of Object.keys(was) as (keyof typeof was)[]) if (was[key] !== is[key]) changes[key] = { from: was[key], to: is[key] };
  const labels = { phone: "Phone", email: "Email", dateOfBirth: "Date of birth", address: "Address", emergencyName: "Emergency contact", emergencyPhone: "Emergency phone" };
  for (const key of PERSONAL) if (before[key] !== after[key]) changes[labels[key]] = null;
  return changes;
}

/**
 * Takes someone off every list for good and erases their contact details. Their attendance, photos,
 * leave and the audit log stay, because those are records about work that happened.
 */
export function deletePerson(db: Database, request: FastifyRequest, actor: Actor, id: string, now: Date) {
  return db.transaction(async (tx) => {
    const person = await lockPerson(tx, actor, id, now);
    if (person.userId === actor.userId) throw invalid("OWN_ACCOUNT", "You can't delete your own account.");
    const today = dateIn(actor.timeZone, now);
    await tx.update(users).set({ status: "deleted", updatedAt: now }).where(eq(users.id, person.userId));
    await tx.update(employeeProfiles).set(NO_PERSONAL).where(eq(employeeProfiles.id, id));
    await tx.update(teamMemberships).set({ validTo: today }).where(and(eq(teamMemberships.employeeId, id), isNull(teamMemberships.validTo)));
    await tx.update(shiftAssignments).set({ validTo: today }).where(and(eq(shiftAssignments.employeeId, id), isNull(shiftAssignments.validTo)));
    await tx.update(leaveRequests).set({ status: "CANCELLED", version: sql`${leaveRequests.version} + 1` }).where(and(eq(leaveRequests.employeeId, id), eq(leaveRequests.status, "PENDING")));
    await revokeSessions(tx, person.userId, "account deleted", now);
    await requireRemainingAdmin(tx, actor.organizationId);
    await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: "employee.deleted", targetType: "employee", targetId: id, details: { employeeCode: person.employeeCode, fullName: person.fullName } });
  });
}

export async function resetPassword(db: Database, request: FastifyRequest, actor: Actor, id: string, defaultPassword: string, now: Date) {
  const passwordHash = await hashPassword(defaultPassword);
  return changePerson(db, actor, id, now, async (tx, person) => {
    if (person.userId === actor.userId) throw invalid("OWN_ACCOUNT", "Change your own password from your account instead.");
    requireSensibleDefault(defaultPassword, person.employeeCode);
    await tx.update(users).set({ passwordHash, mustChangePassword: true, updatedAt: now }).where(eq(users.id, person.userId));
    await revokeSessions(tx, person.userId, "password reset by admin", now);
    await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: "employee.password_reset", targetType: "employee", targetId: id });
  });
}

export function setStatus(db: Database, request: FastifyRequest, actor: Actor, id: string, status: "active" | "deactivated", now: Date) {
  return changePerson(db, actor, id, now, async (tx, person) => {
    if (person.userId === actor.userId) throw invalid("OWN_ACCOUNT", "You can't deactivate your own account.");
    if (status === "active" && person.status !== "active" && person.role.panel === "admin") throw onlyOneAdmin();
    await tx.update(users).set({ status, updatedAt: now }).where(eq(users.id, person.userId));
    if (status === "deactivated") await revokeSessions(tx, person.userId, "account deactivated", now);
    await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: `employee.${status}`, targetType: "employee", targetId: id });
  });
}
