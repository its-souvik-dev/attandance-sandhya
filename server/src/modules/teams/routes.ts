import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Executor } from "../../database/client.js";
import { employeeProfiles, teamMemberships, teams, users } from "../../database/schema.js";
import { actorOf } from "../../plugins/access.js";
import { audit } from "../../shared/audit.js";
import { dateIn } from "../../shared/dates.js";
import { conflict, notFound, violatedConstraint } from "../../shared/errors.js";
import { errors, idParams } from "../../shared/fields.js";
import { setManager } from "./manager.js";

const Team = z.object({ id: z.uuid(), name: z.string(), memberCount: z.number().int(), manager: z.object({ id: z.uuid(), fullName: z.string() }).nullable() });
const name = z.string().trim().min(2, "Enter a team name").max(80);

async function listTeams(db: Executor, organizationId: string, id?: string): Promise<z.infer<typeof Team>[]> {
  const rows = await db.select({
    id: teams.id, name: teams.name, managerId: employeeProfiles.id, managerName: employeeProfiles.fullName,
    memberCount: sql<number>`(select count(*)::int from ${teamMemberships} m join ${employeeProfiles} p on p.id = m.employee_id join ${users} u on u.id = p.user_id
      where m.team_id = ${teams.id} and m.kind = 'member' and m.valid_to is null and u.status = 'active')`,
  }).from(teams)
    .leftJoin(teamMemberships, and(eq(teamMemberships.teamId, teams.id), eq(teamMemberships.kind, "manager"), isNull(teamMemberships.validTo)))
    .leftJoin(employeeProfiles, eq(employeeProfiles.id, teamMemberships.employeeId))
    .where(and(eq(teams.organizationId, organizationId), id ? eq(teams.id, id) : undefined)).orderBy(asc(teams.name));
  return rows.map((r) => ({ id: r.id, name: r.name, memberCount: r.memberCount, manager: r.managerId && r.managerName ? { id: r.managerId, fullName: r.managerName } : null }));
}

const nameTaken = (error: unknown) => {
  if (violatedConstraint(error) === "teams_org_name_key") throw conflict("TEAM_NAME_TAKEN", "A team with that name already exists.");
  throw error;
};

export const teamRoutes: FastifyPluginAsyncZod = async (app) => {
  const tags = ["teams"];
  app.get("/", { config: { access: "teams.manage" }, schema: { tags, response: { 200: z.object({ items: z.array(Team) }), ...errors } } },
    async (request) => ({ items: await listTeams(app.db, actorOf(request).organizationId) }));

  app.post("/", { config: { access: "teams.manage" }, schema: { tags, body: z.strictObject({ name, managerId: z.uuid().nullable() }), response: { 201: Team, ...errors } } }, async (request, reply) => {
    const actor = actorOf(request);
    const team = await app.db.transaction(async (tx) => {
      const [row] = await tx.insert(teams).values({ organizationId: actor.organizationId, name: request.body.name }).returning({ id: teams.id });
      await setManager(tx, actor, row!.id, request.body.managerId, dateIn(actor.timeZone, app.now()));
      await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: "team.created", targetType: "team", targetId: row!.id, details: request.body });
      return (await listTeams(tx, actor.organizationId, row!.id))[0]!;
    }).catch(nameTaken);
    return reply.status(201).send(team);
  });

  app.patch("/:id", { config: { access: "teams.manage" }, schema: { tags, params: idParams, body: z.strictObject({ name, managerId: z.uuid().nullable() }), response: { 200: Team, ...errors } } }, async (request) => {
    const actor = actorOf(request);
    const { id } = request.params;
    return app.db.transaction(async (tx) => {
      const [row] = await tx.select({ id: teams.id }).from(teams).where(and(eq(teams.id, id), eq(teams.organizationId, actor.organizationId))).for("update");
      if (!row) throw notFound("Team");
      await tx.update(teams).set({ name: request.body.name }).where(eq(teams.id, id));
      await setManager(tx, actor, id, request.body.managerId, dateIn(actor.timeZone, app.now()));
      await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: "team.updated", targetType: "team", targetId: id, details: request.body });
      return (await listTeams(tx, actor.organizationId, id))[0]!;
    }).catch(nameTaken);
  });
};

const Member = z.object({ id: z.uuid(), employeeCode: z.string(), fullName: z.string(), jobTitle: z.string().nullable() });

export const managerRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/team", {
    config: { access: "teams.read" },
    schema: { tags: ["manager"], response: { 200: z.object({ teams: z.array(z.object({ id: z.uuid(), name: z.string(), members: z.array(Member) })) }), ...errors } },
  }, async (request) => {
    const actor = actorOf(request);
    const managed = await app.db.select({ id: teams.id, name: teams.name }).from(teamMemberships).innerJoin(teams, eq(teams.id, teamMemberships.teamId))
      .where(and(eq(teamMemberships.organizationId, actor.organizationId), eq(teamMemberships.employeeId, actor.employeeId), eq(teamMemberships.kind, "manager"), isNull(teamMemberships.validTo)))
      .orderBy(asc(teams.name));
    const members = managed.length === 0 ? [] : await app.db.select({
      teamId: teamMemberships.teamId, id: employeeProfiles.id, employeeCode: users.employeeCode, fullName: employeeProfiles.fullName, jobTitle: employeeProfiles.jobTitle,
    }).from(teamMemberships).innerJoin(employeeProfiles, eq(employeeProfiles.id, teamMemberships.employeeId)).innerJoin(users, eq(users.id, employeeProfiles.userId))
      .where(and(inArray(teamMemberships.teamId, managed.map((t) => t.id)), eq(teamMemberships.kind, "member"), isNull(teamMemberships.validTo), eq(users.status, "active")))
      .orderBy(asc(employeeProfiles.fullName));
    return { teams: managed.map((team) => ({ ...team, members: members.filter((m) => m.teamId === team.id) })) };
  });
};
