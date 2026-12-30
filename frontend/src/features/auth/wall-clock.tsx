"use client";

import { useSyncExternalStore } from "react";
import { formatDate, formatTime } from "@/lib/time";

const subscribe = (tick: () => void) => {
  const timer = setInterval(tick, 1000);
  return () => clearInterval(timer);
};
const minuteNow = () => Math.floor(Date.now() / 60_000) * 60_000;

/** Decoration for the sign-in page. Attendance itself only ever uses the server's clock. */
export function WallClock() {
  const now = useSyncExternalStore(subscribe, minuteNow, () => null);
  return (
    <div aria-hidden className="min-h-24 md:min-h-48">
      {now !== null && (
        <>
          <p className="text-6xl leading-none font-light tracking-[-0.045em] tabular-nums md:text-[8.5rem]">{formatTime(now).replace(/\s?[AP]M$/, "")}</p>
          <p className="mt-3 text-white/75 md:mt-5 md:text-lg">{formatDate(now)}</p>
        </>
      )}
    </div>
  );
}
