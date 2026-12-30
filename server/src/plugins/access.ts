import { and, eq, gt, isNull } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  authenticationSessions as sessions, employeeProfiles, organizations, rolePermissions, roles, userRoles, users,
} from "../database/schema.js";
import { cookieNames, readAccess } from "../modules/auth/sessions.js";
import { AppError, forbidden, unauthenticated } from "../shared/errors.js";
import type { Permission } from "../shared/permissions.js";
import type { Actor } from "../types.js";

async function loadActor(app: FastifyInstance, request: FastifyRequest): Promise<Actor | null> {
  const token = request.cookies[cookieNames(app.settings).access];
  const claims = token ? await readAccess(app.settings, token, app.now()) : null;
  if (!claims) return null;
  // Read on every request, so ending a session or changing a role takes effect at once.
  const rows = await app.db.select({
    userId: users.id, organizationId: users.organizationId, timeZone: organizations.timeZone, employeeId: employeeProfiles.id,
    employeeCode: users.employeeCode, fullName: employeeProfiles.fullName, jobTitle: employeeProfiles.jobTitle,
    mustChangePassword: users.mustChangePassword, roleKey: roles.key, roleName: roles.name, panel: roles.panel, permission: rolePermissions.permissionKey,
  }).from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(organizations, eq(organizations.id, users.organizationId))
    .innerJoin(employeeProfiles, eq(employeeProfiles.userId, users.id))
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .leftJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .where(and(eq(sessions.id, claims.sessionId), eq(sessions.userId, claims.userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, app.now()), eq(users.status, "active")));
  const first = rows[0];
  if (!first) return null;
  const { roleKey, roleName, panel, permission: _permission, ...person } = first;
  return {
    ...person, sessionId: claims.sessionId, role: { key: roleKey, name: roleName, panel },
    permissions: new Set(rows.flatMap((r) => (r.permission ? [r.permission as Permission] : []))),
  };
}

export function registerAccess(app: FastifyInstance) {
  app.decorateRequest("actor", null);

  app.addHook("onRoute", (route) => {
    if (route.method !== "HEAD" && route.method !== "OPTIONS" && !route.config?.access) throw new Error(`${route.method} ${route.url} does not declare who may call it`);
  });

  app.addHook("onRequest", async (request) => {
    if (request.is404) return;
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) {
      // SameSite cookies already stop cross-site posts; these two checks do not depend on the browser honouring that.
      if (request.headers.origin !== app.settings.FRONTEND_ORIGIN || request.headers["x-requested-with"] !== "attendance") {
        throw new AppError(403, "BAD_ORIGIN", "This request did not come from the attendance app.");
      }
    }
    const access = request.routeOptions.config.access;
    if (access === "public" || request.method === "OPTIONS") return;
    const actor = await loadActor(app, request);
    if (!actor) throw unauthenticated();
    request.actor = actor;
    if (access === "changing-password") return;
    if (actor.mustChangePassword) throw new AppError(403, "PASSWORD_CHANGE_REQUIRED", "Choose your own password to continue.");
    if (access !== "signed-in" && ![access].flat().some((key) => actor.permissions.has(key as Permission))) throw forbidden();
  });
}

export function actorOf(request: FastifyRequest): Actor {
  if (!request.actor) throw unauthenticated();
  return request.actor;
}
