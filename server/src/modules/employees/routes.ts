import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { actorOf } from "../../plugins/access.js";
import { defaultPassword, errors, idParams, inputDate, panel } from "../../shared/fields.js";
import { createPerson, deletePerson, getVisiblePerson, listPeople, resetPassword, setStatus, updatePerson } from "./service.js";

const status = z.enum(["active", "deactivated"]);
const Employee = z.object({
  id: z.uuid(), employeeCode: z.string(), fullName: z.string(), phone: z.string().nullable(), jobTitle: z.string().nullable(), joinedOn: z.iso.date(), status,
  mustChangePassword: z.boolean(), role: z.object({ id: z.uuid(), key: z.string(), name: z.string(), panel }),
  team: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** Null means they follow the default shift. */
  shift: z.object({ id: z.uuid(), name: z.string() }).nullable(),
});
/** This month so far. */
const Listed = Employee.extend({ daysWorked: z.number().int(), daysWaiting: z.number().int(), foodCost: z.number() });
const Detail = Employee.extend({
  email: z.string().nullable(), dateOfBirth: z.iso.date().nullable(), address: z.string().nullable(), emergencyName: z.string().nullable(), emergencyPhone: z.string().nullable(),
});
const phone = z.string().trim().regex(/^\+?[0-9][0-9 ()-]{5,18}[0-9]$/, "Enter a phone number, such as +91 98765 43210").nullable();
const personal = {
  phone: phone.optional(), email: z.email("Enter a valid email address").max(200).nullable().optional(), dateOfBirth: inputDate.nullable().optional(), address: z.string().trim().max(500).nullable().optional(),
  emergencyName: z.string().trim().max(120).nullable().optional(), emergencyPhone: phone.optional(),
};
const work = { joinedOn: inputDate.optional() };
const team = ["employees.read", "employees.read.team"] as const;
const fullName = z.string().trim().min(2, "Enter their full name").max(120);
const jobTitle = z.string().trim().max(120).nullable();

export const employeeRoutes: FastifyPluginAsyncZod = async (app) => {
  const tags = ["employees"];

  app.get("/", {
    config: { access: team },
    schema: {
      tags, response: { 200: z.object({ items: z.array(Listed), nextCursor: z.string().nullable() }), ...errors },
      querystring: z.object({ search: z.string().trim().max(100).optional(), panel: panel.optional(), status: status.optional(), cursor: z.string().max(400).optional(), limit: z.coerce.number().int().min(1).max(100).default(25) }),
    },
  }, (request) => listPeople(app.db, actorOf(request), request.query, app.now()));

  app.get("/:id", { config: { access: team }, schema: { tags, params: idParams, response: { 200: Detail, ...errors } } },
    (request) => getVisiblePerson(app.db, actorOf(request), request.params.id, app.now()));

  /** The ID is drawn by the server. No role means an employee, the only kind a manager may add, and only to their own team. */
  app.post("/", {
    config: { access: ["employees.manage", "employees.create.team"] },
    schema: { tags, body: z.strictObject({ fullName, ...personal, ...work, jobTitle: jobTitle.optional(), roleId: z.uuid().optional(), teamId: z.uuid().nullable().optional(), shiftId: z.uuid().nullable().optional(), managesTeamIds: z.array(z.uuid()).max(100).optional(), defaultPassword }), response: { 201: Detail, ...errors } },
  }, async (request, reply) => reply.status(201).send(await createPerson(app.db, request, actorOf(request), request.body, app.now())));

  app.patch("/:id", {
    config: { access: ["employees.manage", "employees.edit.team"] },
    schema: { tags, params: idParams, body: z.strictObject({ fullName: fullName.optional(), ...personal, ...work, jobTitle: jobTitle.optional(), roleId: z.uuid().optional(), teamId: z.uuid().nullable().optional(), shiftId: z.uuid().nullable().optional() }), response: { 200: Detail, ...errors } },
  }, (request) => updatePerson(app.db, request, actorOf(request), request.params.id, request.body, app.now()));

  app.delete("/:id", { config: { access: "employees.manage" }, schema: { tags, params: idParams, response: { 204: z.null(), ...errors } } }, async (request, reply) => {
    await deletePerson(app.db, request, actorOf(request), request.params.id, app.now());
    return reply.status(204).send(null);
  });

  app.post("/:id/reset-password", { config: { access: "employees.manage" }, schema: { tags, params: idParams, body: z.strictObject({ defaultPassword }), response: { 200: Detail, ...errors } } },
    (request) => resetPassword(app.db, request, actorOf(request), request.params.id, request.body.defaultPassword, app.now()));

  app.post("/:id/status", { config: { access: "employees.manage" }, schema: { tags, params: idParams, body: z.strictObject({ status }), response: { 200: Detail, ...errors } } },
    (request) => setStatus(app.db, request, actorOf(request), request.params.id, request.body.status, app.now()));
};
