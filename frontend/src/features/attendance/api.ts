import { useSyncExternalStore } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api, ApiError, call } from "@/services/api/client";
import type { CapturedPhoto } from "@/features/camera/camera-dialog";
import type { EventType } from "./day";

/** Server time minus this tab's steady clock. Changing the device's clock has no effect on it. */
export const withClock = <T extends { serverNow: string }>(data: T) => ({ ...data, clockOffset: Date.parse(data.serverNow) - performance.now() });

const everySecond = (tick: () => void) => {
  const timer = setInterval(tick, 1000);
  return () => clearInterval(timer);
};
export const useServerNow = (clockOffset: number) =>
  useSyncExternalStore(everySecond, () => Math.floor((clockOffset + performance.now()) / 1000) * 1000, () => 0);

export const todayKey = ["attendance", "today"];
export const useToday = () => useQuery({ queryKey: todayKey, queryFn: async () => withClock(await call(api.GET("/api/v1/attendance/today"))), staleTime: 0, refetchInterval: 5 * 60_000 });

export const useHistory = (limit: number) => useInfiniteQuery({
  queryKey: ["attendance", "history", limit],
  queryFn: ({ pageParam }) => call(api.GET("/api/v1/attendance/history", { params: { query: { before: pageParam, limit } } })),
  initialPageParam: undefined as string | undefined,
  getNextPageParam: (page) => page.nextBefore ?? undefined,
});

/** Photo links in it last three minutes, so it is always fetched again when opened. */
export const dayKey = (id: string) => ["attendance", "day", id];
export const useDay = (id: string | null) => useQuery({ queryKey: dayKey(id ?? ""), queryFn: () => call(api.GET("/api/v1/attendance/days/{id}", { params: { path: { id: id! } } })), enabled: id !== null, staleTime: 0, gcTime: 0 });

/** One key per photo, so sending the same photo again continues the same attempt and keeps its time. */
const keys = new WeakMap<Blob, string>();

export async function recordEvent(event: EventType, { blob }: CapturedPhoto) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  const sha256 = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const key = keys.get(blob) ?? crypto.randomUUID();
  keys.set(blob, key);
  try {
    const session = await call(api.POST("/api/v1/attendance/uploads", {
      params: { header: { "idempotency-key": key } },
      body: { event, sha256, bytes: blob.size, contentType: blob.type as "image/webp" | "image/jpeg" },
    }));
    if (!session.recorded) {
      const sent = await fetch(session.uploadUrl, { method: "PUT", body: blob, headers: { "content-type": blob.type } });
      if (!sent.ok) throw new Error("The photo was not accepted by storage");
    }
    return withClock(await call(api.POST("/api/v1/attendance/uploads/{id}/finalize", { params: { path: { id: session.sessionId } } })));
  } catch (error) {
    // Only the next, deliberate press may take a new time.
    if (error instanceof ApiError && error.code === "UPLOAD_EXPIRED") keys.delete(blob);
    throw error;
  }
}
