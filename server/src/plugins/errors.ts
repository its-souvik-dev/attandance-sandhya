import { DrizzleQueryError } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import { AppError } from "../shared/errors.js";

/** Drizzle puts every query parameter in its message, which would write password hashes and personal data to the logs. */
export function loggable(error: unknown) {
  if (!(error instanceof DrizzleQueryError)) return error;
  const cause = error.cause as (Error & { code?: string; constraint?: string }) | undefined;
  return { type: "DatabaseError", message: cause?.message, code: cause?.code, constraint: cause?.constraint, query: error.query, stack: error.stack?.split("\n").filter((line) => /^\s+at /.test(line)).join("\n") };
}

export function registerErrors(app: FastifyInstance) {
  const body = (code: string, message: string, requestId: string, details: Record<string, unknown> = {}) => ({ error: { code, message, requestId, details } });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) return reply.status(error.statusCode).send(body(error.code, error.message, request.id, error.details));
    if (hasZodFastifySchemaValidationErrors(error)) {
      const fields = Object.fromEntries(error.validation.map((issue) => [issue.instancePath.replace(/^\//, "") || "body", issue.message ?? "Invalid"]));
      return reply.status(400).send(body("INVALID_REQUEST", "Some fields need attention.", request.id, { fields }));
    }
    const status = error instanceof Error && "statusCode" in error ? Number(error.statusCode) : 500;
    if (status === 429) return reply.status(429).send(body("TOO_MANY_REQUESTS", "Too many requests. Wait a moment and try again.", request.id));
    if (status >= 400 && status < 500) return reply.status(status).send(body("BAD_REQUEST", "The request could not be understood.", request.id));
    request.log.error({ err: loggable(error) }, "unhandled error");
    return reply.status(500).send(body("INTERNAL", "Something went wrong on our side. Nothing was changed.", request.id));
  });
  app.setNotFoundHandler((request, reply) => reply.status(404).send(body("NOT_FOUND", "There is nothing at this address.", request.id)));
}
