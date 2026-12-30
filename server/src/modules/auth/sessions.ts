import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, isNull, ne } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { jwtVerify, SignJWT } from "jose";
import type { Config } from "../../config/env.js";
import type { Database, Executor } from "../../database/client.js";
import { authenticationSessions as sessions } from "../../database/schema.js";
import { isUuid } from "../../shared/fields.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const ACCESS_TTL = 10 * MINUTE;
const REFRESH_TTL = 14 * DAY;
const ABSOLUTE_TTL = 30 * DAY;
/** Two tabs may refresh with the same token at the same moment. */
const ROTATION_GRACE = 20_000;

export const cookieNames = (config: Config) =>
  config.secureCookies ? { access: "__Host-at", refresh: "__Secure-rt" } : { access: "at", refresh: "rt" };
const REFRESH_PATH = "/api/v1/auth";

const digest = (secret: string) => createHash("sha256").update(secret).digest("hex");
const same = (a: string, b: string | null) => b !== null && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export type Tokens = { access: string; refresh: string | null; refreshExpiresAt: Date };

const signAccess = (config: Config, userId: string, sessionId: string, now: Date) =>
  new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: "HS256" }).setSubject(userId)
    .setIssuedAt(Math.floor(now.getTime() / 1000)).setExpirationTime(Math.floor((now.getTime() + ACCESS_TTL) / 1000))
    .sign(new TextEncoder().encode(config.JWT_SECRET));

export async function readAccess(config: Config, token: string, now: Date) {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(config.JWT_SECRET), { algorithms: ["HS256"], currentDate: now });
    return typeof payload.sub === "string" && typeof payload.sid === "string" ? { userId: payload.sub, sessionId: payload.sid } : null;
  } catch {
    return null;
  }
}

export async function openSession(db: Executor, config: Config, request: FastifyRequest, user: { id: string; organizationId: string }, now: Date): Promise<Tokens> {
  const secret = randomBytes(32).toString("base64url");
  const refreshExpiresAt = new Date(now.getTime() + REFRESH_TTL);
  const [row] = await db.insert(sessions).values({
    organizationId: user.organizationId, userId: user.id, refreshHash: digest(secret), rotatedAt: now,
    expiresAt: refreshExpiresAt, absoluteExpiresAt: new Date(now.getTime() + ABSOLUTE_TTL),
    userAgent: request.headers["user-agent"]?.slice(0, 300), ip: request.ip,
  }).returning({ id: sessions.id });
  return { access: await signAccess(config, user.id, row!.id, now), refresh: `${row!.id}.${secret}`, refreshExpiresAt };
}

/** Swaps a refresh token for a new one. Replaying a token that was already swapped ends the session. */
export async function rotateSession(db: Database, config: Config, token: string, now: Date): Promise<Tokens | null> {
  const [sessionId, secret] = token.split(".");
  if (!sessionId || !secret || !isUuid(sessionId)) return null;
  const presented = digest(secret);
  return db.transaction(async (tx) => {
    const [session] = await tx.select().from(sessions).where(eq(sessions.id, sessionId)).for("update");
    if (!session || session.revokedAt || session.expiresAt <= now) return null;
    const access = await signAccess(config, session.userId, session.id, now);
    if (!same(presented, session.refreshHash)) {
      if (same(presented, session.previousRefreshHash) && now.getTime() - session.rotatedAt.getTime() < ROTATION_GRACE) {
        return { access, refresh: null, refreshExpiresAt: session.expiresAt };
      }
      await tx.update(sessions).set({ revokedAt: now, revokedReason: "refresh token reused" }).where(eq(sessions.id, session.id));
      return null;
    }
    const next = randomBytes(32).toString("base64url");
    const refreshExpiresAt = new Date(Math.min(now.getTime() + REFRESH_TTL, session.absoluteExpiresAt.getTime()));
    await tx.update(sessions)
      .set({ refreshHash: digest(next), previousRefreshHash: session.refreshHash, rotatedAt: now, expiresAt: refreshExpiresAt })
      .where(eq(sessions.id, session.id));
    return { access, refresh: `${session.id}.${next}`, refreshExpiresAt };
  });
}

export async function revokeSessions(db: Executor, userId: string, reason: string, now: Date, exceptSessionId?: string) {
  await db.update(sessions).set({ revokedAt: now, revokedReason: reason }).where(and(
    eq(sessions.userId, userId), isNull(sessions.revokedAt), exceptSessionId ? ne(sessions.id, exceptSessionId) : undefined,
  ));
}

export function setCookies(reply: FastifyReply, config: Config, tokens: Tokens) {
  const names = cookieNames(config);
  const shared = { httpOnly: true, secure: config.secureCookies, sameSite: "strict" as const, expires: tokens.refreshExpiresAt };
  reply.setCookie(names.access, tokens.access, { ...shared, path: "/" });
  if (tokens.refresh) reply.setCookie(names.refresh, tokens.refresh, { ...shared, path: REFRESH_PATH });
}

export function clearCookies(reply: FastifyReply, config: Config) {
  const names = cookieNames(config);
  const shared = { httpOnly: true, secure: config.secureCookies, sameSite: "strict" as const };
  reply.clearCookie(names.access, { ...shared, path: "/" }).clearCookie(names.refresh, { ...shared, path: REFRESH_PATH });
}
