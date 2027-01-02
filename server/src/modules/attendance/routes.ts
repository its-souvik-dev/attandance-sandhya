import { and, eq, isNull } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { employeeProfiles } from "../../database/schema.js";
import { actorOf } from "../../plugins/access.js";
import { audit } from "../../shared/audit.js";
import { errors, idParams, inputDate, money } from "../../shared/fields.js";
import { exportAttendance } from "./export.js";
import { setFood } from "./food.js";
import { finalize, history, MAX_PHOTO_BYTES, openUpload, today } from "./recording.js";
import { approve, approveClean, ask, correct, dayDetail, live, reject, reply, requestCorrection, reviewQueue } from "./review.js";
import { personMonth, records } from "./records.js";
import { EVENT_ORDER } from "./rules.js";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const instant = z.iso.datetime();
const event = z.enum(EVENT_ORDER);
const perEvent = <T extends z.ZodType>(value: T) => z.object({ MORNING_CHECK_IN: value.optional(), LUNCH_CHECK_OUT: value.optional(), AFTER_LUNCH_CHECK_IN: value.optional(), FINAL_CHECK_OUT: value.optional() });
const Times = perEvent(instant);
/** A half day has no lunch times; the service checks which ones this day needs. */
const AllTimes = z.object({ MORNING_CHECK_IN: instant, LUNCH_CHECK_OUT: instant.optional(), AFTER_LUNCH_CHECK_IN: instant.optional(), FINAL_CHECK_OUT: instant });
const HalfDay = z.enum(["FIRST", "SECOND"]).nullable();
const Away = z.object({ kind: z.enum(["HOLIDAY", "LEAVE"]), name: z.string() }).nullable();
const Photos = perEvent(z.string());

const Shift = z.object({ workDate: z.iso.date(), name: z.string(), start: instant, end: instant, opensAt: instant, closesAt: instant, halfDay: HalfDay, lateGraceMinutes: z.number().int(), plannedLunchMinutes: z.number().int() });
const Today = z.object({ serverNow: instant, noticeAccepted: z.boolean(), shift: Shift.nullable(), away: Away, next: event.nullable(), recorded: Times, photos: Photos });
const approval = z.enum(["NOT_READY", "PENDING", "APPROVED", "REJECTED", "CLARIFICATION"]);
const Summary = z.object({
  id: z.uuid(), workDate: z.iso.date(), shift: z.object({ name: z.string(), start: instant, end: instant }), halfDay: HalfDay, recorded: Times, effective: Times,
  progress: z.enum(["NOT_STARTED", "WORKING_MORNING", "ON_LUNCH", "WORKING_AFTERNOON", "COMPLETED", "INCOMPLETE"]),
  approval,
  workedMinutes: z.number().int(), lunchMinutes: z.number().int(), approvedMinutes: z.number().int().nullable(), foodCost: z.number().nullable(), flags: z.array(z.string()), version: z.number().int(),
});
const Person = z.object({ id: z.uuid(), fullName: z.string(), jobTitle: z.string().nullable(), employeeCode: z.string() });
/** The payout bill made for a day, if it has one. */
const withBill = { bill: z.object({ id: z.uuid(), code: z.string(), total: z.number() }).nullable() };
const Detail = Summary.extend({
  ...withBill,
  person: Person, own: z.boolean(), photos: Photos, requested: Times.nullable(),
  history: z.array(z.object({ kind: z.enum(["APPROVED", "REJECTED", "ASKED", "CORRECTED", "REPLIED", "CORRECTION_REQUESTED"]), note: z.string().nullable(), minutes: z.number().int().nullable(), at: instant, who: z.string() })),
  attempts: z.array(z.object({ event, at: instant })),
});
const version = z.number().int().min(0);
const note = z.string().trim().min(1, "Write a reason").max(500);

export const attendanceRoutes: FastifyPluginAsyncZod = async (app) => {
  const mine = ["attendance"];
  const review = ["attendance review"];
  // Per person, not per address: a whole office checks in from one connection at the same minute.
  const steady = { max: 30, timeWindow: 60_000, hook: "preHandler" as const, keyGenerator: (request: FastifyRequest) => actorOf(request).userId };

  app.get("/today", { config: { access: "attendance.read.self" }, schema: { tags: mine, response: { 200: Today, ...errors } } }, (request) => today(app, actorOf(request)));

  app.post("/notice", { config: { access: "attendance.create" }, schema: { tags: mine, response: { 200: Today, ...errors } } }, async (request) => {
    const actor = actorOf(request);
    await app.db.transaction(async (tx) => {
      const changed = await tx.update(employeeProfiles).set({ photoNoticeAt: app.now() }).where(and(eq(employeeProfiles.id, actor.employeeId), isNull(employeeProfiles.photoNoticeAt))).returning({ id: employeeProfiles.id });
      if (changed.length > 0) await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: "attendance.notice_accepted", targetType: "employee", targetId: actor.employeeId });
    });
    return today(app, actor);
  });

  app.post("/uploads", {
    config: { access: "attendance.create", rateLimit: steady },
    schema: {
      tags: mine, headers: z.object({ "idempotency-key": z.uuid() }),
      body: z.strictObject({ event, sha256: z.string().regex(/^[0-9a-f]{64}$/), bytes: z.number().int().min(1).max(MAX_PHOTO_BYTES), contentType: z.enum(["image/webp", "image/jpeg"]) }),
      response: { 200: z.object({ sessionId: z.uuid(), occurredAt: instant, expiresAt: instant, recorded: z.boolean(), uploadUrl: z.string() }), ...errors },
    },
  }, (request) => openUpload(app, actorOf(request), request.headers["idempotency-key"], request.body));

  app.post("/uploads/:id/finalize", { config: { access: "attendance.create", rateLimit: steady }, schema: { tags: mine, params: idParams, response: { 200: Today, ...errors } } },
    (request) => finalize(app, request, actorOf(request), request.params.id));

  app.get("/history", {
    config: { access: "attendance.read.self" },
    schema: { tags: mine, querystring: z.object({ before: inputDate.optional(), limit: z.coerce.number().int().min(1).max(50).default(14) }), response: { 200: z.object({ items: z.array(Summary.extend({ reviewerNote: z.string().nullable() })), nextBefore: z.iso.date().nullable() }), ...errors } },
  }, (request) => history(app, actorOf(request), request.query.before, request.query.limit));

  app.get("/live", { config: { access: "attendance.read.team" }, schema: { tags: review, response: { 200: z.object({ serverNow: instant, people: z.array(z.object({ person: Person, team: z.string().nullable(), shift: Shift.nullable(), away: Away, dayId: z.uuid().nullable(), recorded: Times })) }), ...errors } } },
    (request) => live(app, actorOf(request)));

  app.get("/review", {
    config: { access: "attendance.approve" },
    schema: { tags: review, querystring: z.object({ view: z.enum(["open", "decided"]).default("open"), offset: z.coerce.number().int().min(0).max(100_000).default(0), limit: z.coerce.number().int().min(1).max(100).default(50) }), response: { 200: z.object({ items: z.array(Summary.extend({ person: Person })), total: z.number().int() }), ...errors } },
  }, (request) => reviewQueue(app, actorOf(request), request.query.view, request.query.offset, request.query.limit));

  app.post("/review/approve-clean", {
    config: { access: "attendance.approve" },
    schema: { tags: review, body: z.strictObject({ days: z.array(z.object({ id: z.uuid(), version })).min(1).max(100) }), response: { 200: z.object({ approved: z.number().int(), skipped: z.number().int() }), ...errors } },
  }, (request) => approveClean(app, request, actorOf(request), request.body.days));

  app.get("/records", {
    config: { access: "attendance.read.team" },
    schema: {
      tags: review, querystring: z.object({ from: inputDate, to: inputDate, search: z.string().trim().max(100).optional(), approval: approval.optional(), unbilled: z.stringbool().optional(), offset: z.coerce.number().int().min(0).max(100_000).default(0), limit: z.coerce.number().int().min(1).max(100).default(50) }),
      response: { 200: z.object({ items: z.array(Summary.extend({ ...withBill, person: Person.extend({ deleted: z.boolean() }) })), totals: z.object({ days: z.number().int(), approved: z.number().int(), approvedMinutes: z.number().int(), foodCost: z.number() }) }), ...errors },
    },
  }, (request) => records(app, actorOf(request), request.query));

  app.get("/export", {
    config: { access: "reports.export", rateLimit: { ...steady, max: 20 } },
    schema: {
      tags: review, querystring: z.object({ from: inputDate, to: inputDate, panel: z.enum(["manager", "employee"]).optional(), employeeId: z.uuid().optional() }),
      response: { 200: { description: "An Excel workbook", content: { [XLSX]: { schema: z.any() } } }, ...errors },
    },
  }, async (request, reply) => {
    const { name, file } = await exportAttendance(app, request, actorOf(request), request.query);
    return reply.header("content-type", XLSX).header("content-disposition", `attachment; filename="${name}"`).send(file);
  });

  app.put("/food", {
    config: { access: "attendance.approve" },
    schema: { tags: review, body: z.strictObject({ date: inputDate, employeeIds: z.array(z.uuid()).min(1, "Choose at least one person").max(500).optional(), amount: money }), response: { 200: z.object({ days: z.number().int(), skipped: z.number().int(), billed: z.number().int() }), ...errors } },
  }, (request) => setFood(app, request, actorOf(request), request.body));

  app.get("/people/:id", {
    config: { access: "attendance.read.team" },
    schema: {
      tags: review, params: idParams, querystring: z.object({ month: z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, "Enter a month as YYYY-MM") }),
      response: { 200: z.object({
        days: z.array(z.object({ date: z.iso.date(), kind: z.enum(["WORKED", "ABSENT", "LEAVE", "HOLIDAY", "OFF", "EXPECTED", "UPCOMING"]), label: z.string().nullable(), day: Summary.extend(withBill).nullable() })),
        totals: z.object({ worked: z.number().int(), absent: z.number().int(), leave: z.number().int(), waiting: z.number().int(), approvedMinutes: z.number().int(), foodCost: z.number() }),
      }), ...errors },
    },
  }, (request) => personMonth(app, actorOf(request), request.params.id, request.query.month));

  app.get("/days/:id", { config: { access: "attendance.read.self" }, schema: { tags: review, params: idParams, response: { 200: Detail, ...errors } } },
    (request) => dayDetail(app, request, actorOf(request), request.params.id));

  app.post("/days/:id/approve", { config: { access: "attendance.approve" }, schema: { tags: review, params: idParams, body: z.strictObject({ version }), response: { 200: Detail, ...errors } } }, async (request) => {
    await approve(app, request, actorOf(request), request.params.id, request.body.version);
    return dayDetail(app, request, actorOf(request), request.params.id);
  });

  const noted = { "/days/:id/reject": ["attendance.approve", reject], "/days/:id/ask": ["attendance.approve", ask], "/days/:id/reply": ["attendance.create", reply] } as const;
  for (const [path, [access, act]] of Object.entries(noted)) {
    app.post(path, { config: { access }, schema: { tags: review, params: idParams, body: z.strictObject({ version, note }), response: { 200: Detail, ...errors } } }, async (request) => {
      await act(app, request, actorOf(request), request.params.id, request.body.version, request.body.note);
      return dayDetail(app, request, actorOf(request), request.params.id);
    });
  }
  const timed = { "/days/:id/correct": ["attendance.correct", correct], "/days/:id/request-correction": ["attendance.create", requestCorrection] } as const;
  for (const [path, [access, act]] of Object.entries(timed)) {
    app.post(path, { config: { access }, schema: { tags: review, params: idParams, body: z.strictObject({ version, note, times: AllTimes }), response: { 200: Detail, ...errors } } }, async (request) => {
      await act(app, request, actorOf(request), request.params.id, request.body.version, request.body.times, request.body.note);
      return dayDetail(app, request, actorOf(request), request.params.id);
    });
  }
};
