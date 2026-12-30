import type { FastifyInstance } from "fastify";
import { AppError } from "../shared/errors.js";

// Tabs and line breaks are fine; the rest is invisible, and PostgreSQL refuses to store a zero byte.
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function hasHidden(value: unknown): boolean {
  if (typeof value === "string") return HIDDEN.test(value);
  return typeof value === "object" && value !== null && Object.entries(value).some(([key, inner]) => HIDDEN.test(key) || hasHidden(inner));
}

/** Runs before each route's own rules, so no route can forget it. */
export function registerInputGuard(app: FastifyInstance) {
  app.addHook("preValidation", async (request) => {
    if (hasHidden(request.body) || hasHidden(request.query)) throw new AppError(400, "INVALID_REQUEST", "The text contains hidden characters. Type it again instead of pasting it.");
  });
}
