import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import { sql } from "drizzle-orm";
import Fastify from "fastify";
import { jsonSchemaTransform, serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Config } from "./config/env.js";
import type { Database } from "./database/client.js";
import { attendanceRoutes } from "./modules/attendance/routes.js";
import { auditRoutes } from "./modules/audit/routes.js";
import { authRoutes } from "./modules/auth/routes.js";
import { employeeRoutes } from "./modules/employees/routes.js";
import { holidayRoutes, leaveRoutes } from "./modules/leave/routes.js";
import { payoutRoutes } from "./modules/payouts/routes.js";
import { roleRoutes } from "./modules/roles/routes.js";
import { shiftRoutes } from "./modules/shifts/routes.js";
import { managerRoutes, teamRoutes } from "./modules/teams/routes.js";
import { registerAccess } from "./plugins/access.js";
import { registerErrors } from "./plugins/errors.js";
import { registerInputGuard } from "./plugins/input.js";
import type { Storage } from "./shared/storage.js";

type Options = { config: Config; db: Database; storage: Storage; now?: () => Date };

export async function buildApp({ config, db, storage, now = () => new Date() }: Options) {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: ["req.headers.cookie", "req.headers.authorization", "res.headers['set-cookie']"],
      ...(config.NODE_ENV === "development" && { transport: { target: "pino-pretty", options: { ignore: "pid,hostname" } } }),
    },
    bodyLimit: 256 * 1024,
    // Production traffic arrives through Caddy on Docker's private network, and nowhere else.
    trustProxy: config.NODE_ENV === "production" ? "uniquelocal" : false,
    genReqId: () => crypto.randomUUID(),
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.removeContentTypeParser("text/plain");
  app.decorate("db", db).decorate("settings", config).decorate("now", now).decorate("storage", storage);
  app.addHook("onSend", async (request, reply) => { reply.header("x-request-id", request.id).header("cache-control", "no-store"); });

  registerErrors(app);
  await app.register(helmet);
  await app.register(cors, { origin: config.FRONTEND_ORIGIN, credentials: true, methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], allowedHeaders: ["content-type", "x-requested-with", "idempotency-key"], exposedHeaders: ["content-disposition"], maxAge: 600 });
  await app.register(cookie);
  await app.register(rateLimit, { max: 1200, timeWindow: 60_000 });
  await app.register(swagger, { openapi: { info: { title: "Attendance API", version: "1.0.0" } }, transform: jsonSchemaTransform });
  registerAccess(app);
  registerInputGuard(app);

  const Health = z.object({ status: z.literal("ok") });
  app.get("/api/v1/health/live", { config: { access: "public" }, schema: { response: { 200: Health } } }, async () => ({ status: "ok" as const }));
  app.get("/api/v1/health/ready", { config: { access: "public" }, schema: { response: { 200: Health } } }, async () => {
    await db.execute(sql`select 1`);
    return { status: "ok" as const };
  });
  await app.register(authRoutes, { prefix: "/api/v1/auth" });
  await app.register(employeeRoutes, { prefix: "/api/v1/employees" });
  await app.register(roleRoutes, { prefix: "/api/v1/roles" });
  await app.register(teamRoutes, { prefix: "/api/v1/teams" });
  await app.register(shiftRoutes, { prefix: "/api/v1/shifts" });
  await app.register(leaveRoutes, { prefix: "/api/v1/leave" });
  await app.register(holidayRoutes, { prefix: "/api/v1/holidays" });
  await app.register(attendanceRoutes, { prefix: "/api/v1/attendance" });
  await app.register(payoutRoutes, { prefix: "/api/v1/payouts" });
  await app.register(auditRoutes, { prefix: "/api/v1/audit" });
  await app.register(managerRoutes, { prefix: "/api/v1/manager" });
  return app;
}
