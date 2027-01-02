import createClient from "openapi-fetch";
import type { paths } from "./schema";

const BASE = process.env.NEXT_PUBLIC_API_BASE_URL!.replace(/\/api\/v1\/?$/, "");
const HEADERS = { "x-requested-with": "attendance" };

let refreshing: Promise<boolean> | null = null;

/** One refresh at a time per tab, however many requests are waiting on it. */
function refresh() {
  refreshing ??= fetch(`${BASE}/api/v1/auth/refresh`, { method: "POST", credentials: "include", headers: HEADERS })
    .then((response) => response.ok, () => false)
    .finally(() => { refreshing = null; });
  return refreshing;
}

async function fetchWithRefresh(request: Request) {
  const retry = request.clone();
  const response = await fetch(request);
  if (response.status !== 401 || request.url.endsWith("/auth/login")) return response;
  return (await refresh()) ? fetch(retry) : response;
}

export const api = createClient<paths>({ baseUrl: BASE, credentials: "include", headers: HEADERS, fetch: fetchWithRefresh });

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

/** Unwraps a response, or throws an ApiError whose message can be shown as is. */
export async function call<T>(request: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<T> {
  let result;
  try {
    result = await request;
  } catch {
    throw new ApiError(0, "OFFLINE", "The server can't be reached. Check your connection and try again.");
  }
  if (result.response.ok) return result.data as T;
  const body = (result.error as { error?: { code?: string; message?: string; details?: { fields?: Record<string, string> } } } | undefined)?.error;
  // The server checks every field again. If it refuses one, say which rule it broke.
  const [field] = Object.values(body?.details?.fields ?? {});
  throw new ApiError(result.response.status, body?.code ?? "UNKNOWN", field ?? body?.message ?? "Something went wrong. Try again.");
}

export const messageOf = (error: unknown) => (error instanceof ApiError ? error.message : "Something went wrong. Try again.");

type Json<P extends keyof paths, M extends keyof paths[P], S extends number> =
  paths[P][M] extends { responses: Record<S, { content: { "application/json": infer T } }> } ? T : never;

export type Me = Json<"/api/v1/auth/me", "get", 200>;
export type Employee = Json<"/api/v1/employees/{id}", "get", 200>;
export type ListedEmployee = Json<"/api/v1/employees/", "get", 200>["items"][number];
export type AttendanceRecord = Json<"/api/v1/attendance/records", "get", 200>["items"][number];
export type PersonMonth = Json<"/api/v1/attendance/people/{id}", "get", 200>;
export type AuditEntry = Json<"/api/v1/audit/", "get", 200>["items"][number];
export type Role = Json<"/api/v1/roles/", "get", 200>["items"][number];
export type Team = Json<"/api/v1/teams/", "get", 200>["items"][number];
export type Shift = Json<"/api/v1/shifts/", "get", 200>["items"][number];
export type Today = Json<"/api/v1/attendance/today", "get", 200>;
export type Live = Json<"/api/v1/attendance/live", "get", 200>;
export type PastDay = Json<"/api/v1/attendance/history", "get", 200>["items"][number];
export type ReviewDay = Json<"/api/v1/attendance/review", "get", 200>["items"][number];
export type DayDetail = Json<"/api/v1/attendance/days/{id}", "get", 200>;
export type LeaveBalance = Json<"/api/v1/leave/balances", "get", 200>["items"][number];
export type LeaveRequest = Json<"/api/v1/leave/requests", "get", 200>["items"][number];
export type LeaveToReview = Json<"/api/v1/leave/review", "get", 200>["items"][number];
export type LeaveType = Json<"/api/v1/leave/types", "get", 200>["items"][number];
export type Bill = Json<"/api/v1/payouts/{id}", "get", 200>;
export type Panel = Me["role"]["panel"];
