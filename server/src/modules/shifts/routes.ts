import { and, asc, eq, sql } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Executor } from "../../database/client.js";
import { shifts } from "../../database/schema.js";
import { actorOf } from "../../plugins/access.js";
import { audit } from "../../shared/audit.js";
import { conflict, invalid, notFound, violatedConstraint } from "../../shared/errors.js";
import { errors, idParams } from "../../shared/fields.js";

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time");
const minutes = (max: number) => z.number().int().min(0).max(max);
const fields = {
  name: z.string().trim().min(2, "Enter a shift name").max(80), startTime: clock, endTime: clock,
  workingDays: z.array(z.number().int().min(1).max(7)).min(1, "Choose at least one day").max(7),
  plannedLunchMinutes: minutes(180), lateGraceMinutes: minutes(120), earlyGraceMinutes: minutes(120),
};
const Shift = z.object({ id: z.uuid(), ...fields, isDefault: z.boolean() });
const Body = z.strictObject(fields).refine((s) => s.startTime !== s.endTime, { path: ["endTime"], message: "The shift must end at a different time than it starts" });

const listShifts = (db: Executor, organizationId: string, id?: string) => db.select({
  id: shifts.id, name: shifts.name, startTime: sql<string>`to_char(${shifts.startTime}, 'HH24:MI')`, endTime: sql<string>`to_char(${shifts.endTime}, 'HH24:MI')`,
  workingDays: shifts.workingDays, plannedLunchMinutes: shifts.plannedLunchMinutes, lateGraceMinutes: shifts.lateGraceMinutes, earlyGraceMinutes: shifts.earlyGraceMinutes,
  isDefault: shifts.isDefault,
}).from(shifts).where(and(eq(shifts.organizationId, organizationId), id ? eq(shifts.id, id) : undefined)).orderBy(asc(shifts.name));

const nameTaken = (error: unknown) => {
  if (violatedConstraint(error) === "shifts_org_name_key") throw conflict("SHIFT_NAME_TAKEN", "A shift with that name already exists.");
  throw error;
};
const clean = (body: z.infer<typeof Body>) => ({ ...body, workingDays: [...new Set(body.workingDays)].sort() });
/** A shift and its lunch have to leave time to work. */
function requireRoom({ startTime, endTime, plannedLunchMinutes }: z.infer<typeof Body>) {
  const at = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const length = (at(endTime) - at(startTime) + 1440) % 1440;
  if (length > 16 * 60) throw invalid("SHIFT_TOO_LONG", "A shift can be at most 16 hours.");
  if (length <= plannedLunchMinutes) throw invalid("SHIFT_TOO_SHORT", "The shift must be longer than its lunch.");
}

export const shiftRoutes: FastifyPluginAsyncZod = async (app) => {
  const tags = ["shifts"];
  app.get("/", { config: { access: "shifts.manage" }, schema: { tags, response: { 200: z.object({ items: z.array(Shift) }), ...errors } } },
    async (request) => ({ items: await listShifts(app.db, actorOf(request).organizationId) }));

  app.post("/", { config: { access: "shifts.manage" }, schema: { tags, body: Body, response: { 201: Shift, ...errors } } }, async (request, reply) => {
    const { organizationId, userId: actorUserId } = actorOf(request);
    requireRoom(request.body);
    const shift = await app.db.transaction(async (tx) => {
      const [row] = await tx.insert(shifts).values({ organizationId, ...clean(request.body) }).returning({ id: shifts.id });
      await audit(tx, request, { organizationId, actorUserId, action: "shift.created", targetType: "shift", targetId: row!.id, details: request.body });
      return (await listShifts(tx, organizationId, row!.id))[0]!;
    }).catch(nameTaken);
    return reply.status(201).send(shift);
  });

  app.patch("/:id", { config: { access: "shifts.manage" }, schema: { tags, params: idParams, body: Body, response: { 200: Shift, ...errors } } }, async (request) => {
    const { organizationId, userId: actorUserId } = actorOf(request);
    const { id } = request.params;
    requireRoom(request.body);
    return app.db.transaction(async (tx) => {
      const changed = await tx.update(shifts).set(clean(request.body)).where(and(eq(shifts.id, id), eq(shifts.organizationId, organizationId))).returning({ id: shifts.id });
      if (changed.length === 0) throw notFound("Shift");
      await audit(tx, request, { organizationId, actorUserId, action: "shift.updated", targetType: "shift", targetId: id, details: request.body });
      return (await listShifts(tx, organizationId, id))[0]!;
    }).catch(nameTaken);
  });
};
