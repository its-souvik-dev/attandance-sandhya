import type { Config } from "./config/env.js";
import type { Database } from "./database/client.js";
import type { Storage } from "./shared/storage.js";
import type { Panel, Permission } from "./shared/permissions.js";

export type Actor = {
  userId: string;
  organizationId: string;
  timeZone: string;
  sessionId: string;
  employeeId: string;
  employeeCode: string;
  fullName: string;
  jobTitle: string | null;
  role: { key: string; name: string; panel: Panel };
  permissions: ReadonlySet<Permission>;
  mustChangePassword: boolean;
};

/** Every route states one of these, or several permissions of which any one is enough. The app refuses to start otherwise. */
export type Access = "public" | "signed-in" | "changing-password" | Permission | readonly Permission[];

declare module "fastify" {
  interface FastifyInstance { db: Database; settings: Config; storage: Storage; now: () => Date }
  interface FastifyRequest { actor: Actor | null }
  interface FastifyContextConfig { access?: Access }
}
