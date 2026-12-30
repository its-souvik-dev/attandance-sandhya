export class AppError extends Error {
  constructor(readonly statusCode: number, readonly code: string, message: string, readonly details: Record<string, unknown> = {}) {
    super(message);
  }
}

export const unauthenticated = () => new AppError(401, "UNAUTHENTICATED", "Sign in to continue.");
export const forbidden = () => new AppError(403, "FORBIDDEN", "Your role does not allow this.");
export const notFound = (what: string) => new AppError(404, "NOT_FOUND", `${what} not found.`);
export const conflict = (code: string, message: string, details = {}) => new AppError(409, code, message, details);
export const invalid = (code: string, message: string, details = {}) => new AppError(422, code, message, details);

/** Walks Drizzle's wrapper to the PostgreSQL error underneath. */
export function violatedConstraint(error: unknown): string | undefined {
  for (let e = error; e instanceof Error; e = e.cause) {
    if ("constraint" in e && typeof e.constraint === "string") return e.constraint;
  }
}
