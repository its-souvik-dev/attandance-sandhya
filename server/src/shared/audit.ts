import type { FastifyRequest } from "fastify";
import type { Executor } from "../database/client.js";
import { auditLogs } from "../database/schema.js";

type Entry = {
  organizationId: string;
  actorUserId: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  details?: Record<string, unknown>;
};

/** Written in the same transaction as the change it describes. Never put secrets in details. */
export async function audit(db: Executor, request: FastifyRequest, entry: Entry) {
  await db.insert(auditLogs).values({ ...entry, requestId: request.id, ip: request.ip });
}
