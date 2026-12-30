import { and, asc, eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { holidays, leaveTypes } from "../../database/schema.js";
import { actorOf } from "../../plugins/access.js";
import { audit } from "../../shared/audit.js";
import { dateIn } from "../../shared/dates.js";
import { conflict, notFound, violatedConstraint } from "../../shared/errors.js";
import { errors, idParams, inputDate } from "../../shared/fields.js";
import { holidaysBetween } from "./calendar.js";
import { balances, cancelOwn, decide, leaveQueue, measure, ownRequests, requestLeave } from "./service.js";

const year = z.coerce.number().int().min(2000).max(2100);
const day = inputDate;
const half = z.enum(["FIRST", "SECOND"]);
const version = z.number().int().min(0);
const note = z.string().trim().min(1, "Write a reason").max(500);
const page = { offset: z.coerce.number().int().min(0).max(100_000).default(0), limit: z.coerce.number().int().min(1).max(100).default(20) };

const TypeName = z.object({ id: z.uuid(), name: z.string(), paid: z.boolean() });
const Request = z.object({
  id: z.uuid(), type: TypeName, startsOn: day, endsOn: day, halfDay: half.nullable(), days: z.number(), note: z.string().nullable(),
  status: z.enum(["PENDING", "APPROVED", "REJECTED", "CANCELLED"]), decidedBy: z.string().nullable(), decisionNote: z.string().nullable(), createdAt: z.iso.datetime(), version,
});
const Reviewed = Request.extend({
  person: z.object({ id: z.uuid(), fullName: z.string(), jobTitle: z.string().nullable(), employeeCode: z.string() }),
  remaining: z.number().nullable(), alsoAway: z.array(z.string()), worked: z.array(day),
});

const typeFields = { name: z.string().trim().min(2, "Enter a name").max(60), paid: z.boolean(), yearlyDays: z.number().min(0).max(366).multipleOf(0.5, "Use whole or half days").nullable(), active: z.boolean() };
const LeaveType = z.object({ id: z.uuid(), ...typeFields });
const nameTaken = (error: unknown) => {
  if (violatedConstraint(error) === "leave_types_org_name_key") throw conflict("LEAVE_TYPE_TAKEN", "A leave type with that name already exists.");
  throw error;
};

export const leaveRoutes: FastifyPluginAsyncZod = async (app) => {
  const mine = ["leave"];
  const review = ["leave review"];

  app.get("/balances", { config: { access: "leave.request" }, schema: { tags: mine, querystring: z.object({ year: year.optional() }), response: { 200: z.object({ year: z.number().int(), items: z.array(z.object({ type: TypeName, yearlyDays: z.number().nullable(), active: z.boolean(), used: z.number(), pending: z.number(), remaining: z.number().nullable() })) }), ...errors } } }, async (request) => {
    const actor = actorOf(request);
    const chosen = request.query.year ?? Number(dateIn(actor.timeZone, app.now()).slice(0, 4));
    return { year: chosen, items: await balances(app, actor, chosen) };
  });

  app.get("/measure", { config: { access: "leave.request" }, schema: { tags: mine, querystring: z.object({ startsOn: day, endsOn: day, halfDay: half.optional() }), response: { 200: z.object({ days: z.number(), holidays: z.array(z.object({ date: day, name: z.string() })) }), ...errors } } },
    (request) => measure(app, actorOf(request), { ...request.query, halfDay: request.query.halfDay ?? null }));

  app.get("/requests", { config: { access: "leave.request" }, schema: { tags: mine, querystring: z.object(page), response: { 200: z.object({ items: z.array(Request), total: z.number().int() }), ...errors } } },
    (request) => ownRequests(app, actorOf(request), request.query.offset, request.query.limit));

  app.post("/requests", {
    config: { access: "leave.request" },
    schema: { tags: mine, body: z.strictObject({ typeId: z.uuid(), startsOn: day, endsOn: day, halfDay: half.nullable(), note: z.string().trim().max(500).nullable() }), response: { 201: Request, ...errors } },
  }, async (request, reply) => reply.status(201).send(await requestLeave(app, request, actorOf(request), { ...request.body, note: request.body.note || null })));

  app.post("/requests/:id/cancel", { config: { access: "leave.request" }, schema: { tags: mine, params: idParams, body: z.strictObject({ version }), response: { 200: Request, ...errors } } },
    (request) => cancelOwn(app, request, actorOf(request), request.params.id, request.body.version));

  app.get("/review", { config: { access: "leave.approve" }, schema: { tags: review, querystring: z.object({ view: z.enum(["open", "decided"]).default("open"), ...page }), response: { 200: z.object({ items: z.array(Reviewed), total: z.number().int() }), ...errors } } },
    (request) => leaveQueue(app, actorOf(request), request.query.view, request.query.offset, request.query.limit));

  app.post("/requests/:id/approve", { config: { access: "leave.approve" }, schema: { tags: review, params: idParams, body: z.strictObject({ version }), response: { 200: Reviewed, ...errors } } },
    (request) => decide(app, request, actorOf(request), request.params.id, request.body.version, { status: "APPROVED" }));
  for (const [path, status] of [["reject", "REJECTED"], ["revoke", "CANCELLED"]] as const) {
    app.post(`/requests/:id/${path}`, { config: { access: "leave.approve" }, schema: { tags: review, params: idParams, body: z.strictObject({ version, note }), response: { 200: Reviewed, ...errors } } },
      (request) => decide(app, request, actorOf(request), request.params.id, request.body.version, { status, note: request.body.note }));
  }

  const { id, name, paid, yearlyDays, active } = leaveTypes;
  const columns = { id, name, paid, yearlyDays, active };
  app.get("/types", { config: { access: "leave.manage" }, schema: { tags: ["leave settings"], response: { 200: z.object({ items: z.array(LeaveType) }), ...errors } } },
    async (request) => ({ items: await app.db.select(columns).from(leaveTypes).where(eq(leaveTypes.organizationId, actorOf(request).organizationId)).orderBy(asc(name)) }));

  app.post("/types", { config: { access: "leave.manage" }, schema: { tags: ["leave settings"], body: z.strictObject(typeFields), response: { 201: LeaveType, ...errors } } }, async (request, reply) => {
    const { organizationId, userId: actorUserId } = actorOf(request);
    return reply.status(201).send(await app.db.transaction(async (tx) => {
      const [row] = await tx.insert(leaveTypes).values({ organizationId, ...request.body }).returning(columns);
      await audit(tx, request, { organizationId, actorUserId, action: "leave_type.created", targetType: "leave_type", targetId: row!.id, details: request.body });
      return row!;
    }).catch(nameTaken));
  });

  app.patch("/types/:id", { config: { access: "leave.manage" }, schema: { tags: ["leave settings"], params: idParams, body: z.strictObject(typeFields), response: { 200: LeaveType, ...errors } } }, async (request) => {
    const { organizationId, userId: actorUserId } = actorOf(request);
    return app.db.transaction(async (tx) => {
      const [row] = await tx.update(leaveTypes).set(request.body).where(and(eq(id, request.params.id), eq(leaveTypes.organizationId, organizationId))).returning(columns);
      if (!row) throw notFound("Leave type");
      await audit(tx, request, { organizationId, actorUserId, action: "leave_type.updated", targetType: "leave_type", targetId: row.id, details: request.body });
      return row;
    }).catch(nameTaken);
  });
};

const Holiday = z.object({ id: z.uuid(), date: day, name: z.string() });

export const holidayRoutes: FastifyPluginAsyncZod = async (app) => {
  const tags = ["holidays"];
  app.get("/", { config: { access: "signed-in" }, schema: { tags, querystring: z.object({ year }), response: { 200: z.object({ items: z.array(Holiday) }), ...errors } } },
    async (request) => ({ items: await holidaysBetween(app.db, actorOf(request).organizationId, `${request.query.year}-01-01`, `${request.query.year}-12-31`) }));

  app.post("/", { config: { access: "leave.manage" }, schema: { tags, body: z.strictObject({ date: day, name: z.string().trim().min(2, "Enter a name").max(80) }), response: { 201: Holiday, ...errors } } }, async (request, reply) => {
    const { organizationId, userId: actorUserId } = actorOf(request);
    return reply.status(201).send(await app.db.transaction(async (tx) => {
      const [row] = await tx.insert(holidays).values({ organizationId, ...request.body }).returning({ id: holidays.id, date: holidays.date, name: holidays.name });
      await audit(tx, request, { organizationId, actorUserId, action: "holiday.added", targetType: "holiday", targetId: row!.id, details: request.body });
      return row!;
    }).catch((error: unknown) => {
      if (violatedConstraint(error) === "holidays_org_date_key") throw conflict("HOLIDAY_TAKEN", "There is already a holiday on that date.");
      throw error;
    }));
  });

  app.delete("/:id", { config: { access: "leave.manage" }, schema: { tags, params: idParams, response: { 204: z.null(), ...errors } } }, async (request, reply) => {
    const { organizationId, userId: actorUserId } = actorOf(request);
    await app.db.transaction(async (tx) => {
      const [row] = await tx.delete(holidays).where(and(eq(holidays.id, request.params.id), eq(holidays.organizationId, organizationId))).returning({ id: holidays.id, date: holidays.date, name: holidays.name });
      if (!row) throw notFound("Holiday");
      await audit(tx, request, { organizationId, actorUserId, action: "holiday.removed", targetType: "holiday", targetId: row.id, details: { date: row.date, name: row.name } });
    });
    return reply.status(204).send(null);
  });
};
