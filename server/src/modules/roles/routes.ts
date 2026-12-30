import { asc, eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { roles } from "../../database/schema.js";
import { actorOf } from "../../plugins/access.js";
import { errors, panel } from "../../shared/fields.js";

export const roleRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/", {
    config: { access: "employees.read" },
    schema: { tags: ["roles"], response: { 200: z.object({ items: z.array(z.object({ id: z.uuid(), key: z.string(), name: z.string(), panel })) }), ...errors } },
  }, async (request) => ({
    items: await app.db.select({ id: roles.id, key: roles.key, name: roles.name, panel: roles.panel }).from(roles)
      .where(eq(roles.organizationId, actorOf(request).organizationId)).orderBy(asc(roles.name)),
  }));
};
