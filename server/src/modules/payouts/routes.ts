import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { actorOf } from "../../plugins/access.js";
import { errors, idParams, inputDate, money } from "../../shared/fields.js";
import { cancelBill, createBill, getBill, listBills, myBills } from "./service.js";

const instant = z.iso.datetime();
const Bill = z.object({
  id: z.uuid(), code: z.string(), company: z.string(), person: z.object({ id: z.uuid(), fullName: z.string(), jobTitle: z.string().nullable(), employeeCode: z.string() }),
  dayId: z.uuid(), workDate: z.iso.date(), minutes: z.number().int(), workPay: z.number(), foodCost: z.number().nullable(), total: z.number(), note: z.string().nullable(),
  createdAt: instant, createdBy: z.string(), cancelled: z.object({ at: instant, by: z.string(), reason: z.string() }).nullable(),
});
const paging = { offset: z.coerce.number().int().min(0).max(100_000).default(0), limit: z.coerce.number().int().min(1).max(100).default(50) };

export const payoutRoutes: FastifyPluginAsyncZod = async (app) => {
  const tags = ["payouts"];

  app.get("/", {
    config: { access: "payouts.manage" },
    schema: { tags, querystring: z.object({ from: inputDate, to: inputDate, search: z.string().trim().max(100).optional(), ...paging }), response: { 200: z.object({ items: z.array(Bill), totals: z.object({ count: z.number().int(), cancelled: z.number().int(), amount: z.number() }) }), ...errors } },
  }, (request) => listBills(app, actorOf(request), request.query));

  app.get("/mine", { config: { access: "attendance.read.self" }, schema: { tags, querystring: z.object(paging), response: { 200: z.object({ items: z.array(Bill), total: z.number().int() }), ...errors } } },
    (request) => myBills(app, actorOf(request), request.query.offset, request.query.limit));

  app.get("/:id", { config: { access: "attendance.read.self" }, schema: { tags, params: idParams, response: { 200: Bill, ...errors } } },
    (request) => getBill(app.db, actorOf(request), request.params.id));

  app.post("/", {
    config: { access: "payouts.manage" },
    schema: { tags, body: z.strictObject({ dayId: z.uuid(), workPay: money.refine((value) => value > 0, "Enter an amount above 0"), note: z.string().trim().max(300).nullable().optional() }), response: { 201: Bill, ...errors } },
  }, async (request, reply) => reply.status(201).send(await createBill(app, request, actorOf(request), request.body)));

  app.post("/:id/cancel", { config: { access: "payouts.manage" }, schema: { tags, params: idParams, body: z.strictObject({ reason: z.string().trim().min(1, "Write a reason").max(300) }), response: { 200: Bill, ...errors } } },
    (request) => cancelBill(app, request, actorOf(request), request.params.id, request.body.reason));
};
