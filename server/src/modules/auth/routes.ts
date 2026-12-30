import { eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { authenticationSessions, users } from "../../database/schema.js";
import { actorOf } from "../../plugins/access.js";
import { AttemptLimiter } from "../../shared/attempt-limiter.js";
import { audit } from "../../shared/audit.js";
import { AppError, invalid, unauthenticated } from "../../shared/errors.js";
import { chosenPassword, employeeCode, errors, panel } from "../../shared/fields.js";
import { checkPassword, hashPassword } from "../../shared/passwords.js";
import type { Actor } from "../../types.js";
import { clearCookies, cookieNames, openSession, revokeSessions, rotateSession, setCookies } from "./sessions.js";

const Me = z.object({
  userId: z.uuid(), employeeId: z.uuid(), employeeCode: z.string(), fullName: z.string(), jobTitle: z.string().nullable(),
  role: z.object({ key: z.string(), name: z.string(), panel }), permissions: z.array(z.string()), mustChangePassword: z.boolean(), timeZone: z.string(),
  serverNow: z.iso.datetime(),
});

const present = (actor: Actor, now: Date): z.infer<typeof Me> => ({
  userId: actor.userId, employeeId: actor.employeeId, employeeCode: actor.employeeCode, fullName: actor.fullName, jobTitle: actor.jobTitle,
  role: actor.role, permissions: [...actor.permissions].sort(), mustChangePassword: actor.mustChangePassword, timeZone: actor.timeZone, serverNow: now.toISOString(),
});

const WINDOW = 15 * 60_000;

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  // Employee IDs are guessable, so a stranger must not be able to lock a colleague out everywhere:
  // the strict limit is per person and address, the per-person limit across addresses is looser.
  const perAddress = new AttemptLimiter(5, WINDOW);
  const perAccount = new AttemptLimiter(30, WINDOW);

  app.post("/login", {
    config: { access: "public", rateLimit: { max: 120, timeWindow: 60_000 } },
    schema: { tags: ["auth"], body: z.strictObject({ employeeCode: z.string().trim().toUpperCase().min(1).max(64), password: z.string().min(1).max(128) }), response: { 204: z.null(), ...errors } },
  }, async (request, reply) => {
    const { employeeCode: code, password } = request.body;
    const now = app.now();
    const addressKey = `${code} ${request.ip}`;
    const wait = Math.max(perAddress.retryAfter(addressKey, now.getTime()), perAccount.retryAfter(code, now.getTime()));
    if (wait > 0) {
      reply.header("retry-after", wait);
      throw new AppError(429, "TOO_MANY_ATTEMPTS", "Too many attempts. Wait a few minutes, or ask your admin to reset your password.", { retryAfterSeconds: wait });
    }
    const [user] = await app.db.select().from(users).where(eq(users.employeeCode, code));
    const correct = await checkPassword(user?.passwordHash, password);
    if (!user || !correct || user.status !== "active") {
      perAddress.fail(addressKey, now.getTime());
      perAccount.fail(code, now.getTime());
      if (user) await audit(app.db, request, { organizationId: user.organizationId, actorUserId: null, action: "auth.login_failed", targetType: "user", targetId: user.id });
      // One message for every cause, so the form does not confirm which IDs exist.
      throw new AppError(401, "WRONG_CREDENTIALS", "That employee ID and password don't match an active account.");
    }
    perAddress.clear(addressKey);
    const tokens = await app.db.transaction(async (tx) => {
      const opened = await openSession(tx, app.settings, request, user, now);
      await audit(tx, request, { organizationId: user.organizationId, actorUserId: user.id, action: "auth.login" });
      return opened;
    });
    setCookies(reply, app.settings, tokens);
    return reply.status(204).send(null);
  });

  app.post("/refresh", { config: { access: "public" }, schema: { tags: ["auth"], response: { 204: z.null(), ...errors } } }, async (request, reply) => {
    const token = request.cookies[cookieNames(app.settings).refresh];
    const tokens = token ? await rotateSession(app.db, app.settings, token, app.now()) : null;
    if (!tokens) {
      clearCookies(reply, app.settings);
      throw unauthenticated();
    }
    setCookies(reply, app.settings, tokens);
    return reply.status(204).send(null);
  });

  app.post("/logout", { config: { access: "changing-password" }, schema: { tags: ["auth"], response: { 204: z.null(), ...errors } } }, async (request, reply) => {
    const actor = actorOf(request);
    const now = app.now();
    await app.db.transaction(async (tx) => {
      await tx.update(authenticationSessions).set({ revokedAt: now, revokedReason: "signed out" }).where(eq(authenticationSessions.id, actor.sessionId));
      await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: "auth.logout" });
    });
    clearCookies(reply, app.settings);
    return reply.status(204).send(null);
  });

  app.get("/me", { config: { access: "changing-password" }, schema: { tags: ["auth"], response: { 200: Me, ...errors } } }, async (request) => present(actorOf(request), app.now()));

  app.post("/password", {
    config: { access: "changing-password", rateLimit: { max: 20, timeWindow: 60_000 } },
    schema: { tags: ["auth"], body: z.strictObject({ currentPassword: z.string().min(1).max(128), newPassword: chosenPassword }), response: { 204: z.null(), ...errors } },
  }, async (request, reply) => {
    const actor = actorOf(request);
    const { currentPassword, newPassword } = request.body;
    const [user] = await app.db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, actor.userId));
    if (!(await checkPassword(user?.passwordHash, currentPassword))) throw invalid("WRONG_PASSWORD", "The current password is not right.");
    if (newPassword === currentPassword) throw invalid("PASSWORD_UNCHANGED", "Choose a password different from the current one.");
    if (newPassword.toUpperCase().includes(employeeCode.parse(actor.employeeCode))) throw invalid("PASSWORD_CONTAINS_ID", "Your password can't contain your employee ID.");
    const passwordHash = await hashPassword(newPassword);
    const now = app.now();
    await app.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash, mustChangePassword: false, updatedAt: now }).where(eq(users.id, actor.userId));
      await revokeSessions(tx, actor.userId, "password changed", now, actor.sessionId);
      await audit(tx, request, { organizationId: actor.organizationId, actorUserId: actor.userId, action: "auth.password_changed" });
    });
    return reply.status(204).send(null);
  });
};
