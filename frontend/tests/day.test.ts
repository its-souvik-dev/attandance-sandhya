import { describe, expect, it } from "vitest";
import { firstOutOfOrder, nextEvent, progressOf, segmentsOf, totalOf, type DayEvents } from "@/features/attendance/day";
import { domainFor, hourTicks, spread, toPercent } from "@/components/day-band/scale";
import { formatDuration, formatHour, formatTime, formatTimer, HOUR, MINUTE, resolveShiftTimes, wallTimeToInstant } from "@/lib/time";

const day = (times: string[], date = "2026-12-30"): DayEvents => {
  const [a, b, c, d] = resolveShiftTimes(date, times);
  return { MORNING_CHECK_IN: a, LUNCH_CHECK_OUT: b, AFTER_LUNCH_CHECK_IN: c, FINAL_CHECK_OUT: d };
};

describe("attendance day", () => {
  it("matches the worked example in the brief", () => {
    const segments = segmentsOf(day(["10:00", "13:30", "14:00", "18:30"]));
    expect(formatDuration(totalOf(segments, "work"))).toBe("8 h 00 m");
    expect(formatDuration(totalOf(segments, "lunch"))).toBe("30 min");
  });
  it("walks through the four events in order", () => {
    const full = day(["10:00", "13:30", "14:00", "18:30"]);
    expect(progressOf({})).toBe("NOT_STARTED");
    expect(progressOf({ MORNING_CHECK_IN: full.MORNING_CHECK_IN })).toBe("WORKING_MORNING");
    expect(nextEvent({ MORNING_CHECK_IN: 1, LUNCH_CHECK_OUT: 2 })).toBe("AFTER_LUNCH_CHECK_IN");
    expect(progressOf(full)).toBe("COMPLETED");
    expect(nextEvent(full)).toBeNull();
  });
  it("extends only the open segment to now", () => {
    const { MORNING_CHECK_IN } = day(["10:00"]);
    const segments = segmentsOf({ MORNING_CHECK_IN }, null, MORNING_CHECK_IN! + 90 * MINUTE);
    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({ kind: "work", live: true });
    expect(totalOf(segments, "work")).toBe(90 * MINUTE);
  });
  it("keeps an overnight shift on its starting day", () => {
    const night = day(["22:00", "01:30", "02:00", "06:00"]);
    expect(firstOutOfOrder(night)).toBeNull();
    expect(totalOf(segmentsOf(night), "work")).toBe(7.5 * HOUR);
  });
  it("treats half a day as one stretch of work without lunch", () => {
    const [start, end] = resolveShiftTimes("2026-12-30", ["10:00", "14:15"]);
    const half: DayEvents = { MORNING_CHECK_IN: start, FINAL_CHECK_OUT: end };
    expect(nextEvent({ MORNING_CHECK_IN: start }, "SECOND")).toBe("FINAL_CHECK_OUT");
    expect([progressOf(half, "SECOND"), firstOutOfOrder(half, "SECOND"), totalOf(segmentsOf(half, "SECOND"), "work")]).toEqual(["COMPLETED", null, 4.25 * HOUR]);
  });
  it("names the event that is missing or out of order", () => {
    expect(firstOutOfOrder({ MORNING_CHECK_IN: 5, LUNCH_CHECK_OUT: 5 })).toBe("LUNCH_CHECK_OUT");
    expect(firstOutOfOrder({ MORNING_CHECK_IN: 5 })).toBe("LUNCH_CHECK_OUT");
  });
});

describe("time", () => {
  it("converts organization wall time", () => {
    expect(new Date(wallTimeToInstant("2026-12-30", "10:00")).toISOString()).toBe("2026-12-30T04:30:00.000Z");
    expect(new Date(wallTimeToInstant("2026-07-01", "10:00", "Europe/London")).toISOString()).toBe("2026-07-01T09:00:00.000Z");
    expect(formatTime(wallTimeToInstant("2026-12-30", "00:05"))).toBe("12:05\u00a0AM");
  });
  it("formats the running timer", () => expect(formatTimer(3 * HOUR + 12 * MINUTE + 40_000)).toBe("3:12:40"));
});

describe("band scale", () => {
  const shift = { start: 10 * HOUR, end: 18 * HOUR };
  it("widens for early and late events, but not otherwise", () => {
    expect(domainFor(shift, [11 * HOUR])).toEqual(shift);
    expect(domainFor(shift, [9.5 * HOUR, 19.2 * HOUR])).toEqual({ start: 9.5 * HOUR, end: 19.25 * HOUR });
    expect(domainFor(shift, [18 * HOUR + 1000])).toEqual(shift);
  });
  it("clamps positions", () => {
    expect(toPercent(14 * HOUR, shift)).toBe(50);
    expect(toPercent(30 * HOUR, shift)).toBe(100);
  });
  it("separates crowded pins without leaving the track", () => {
    expect(spread([0, 10, 12, 100], 20, 100)).toEqual([0, 20, 40, 100]);
    expect(spread([90, 95, 99], 20, 100)).toEqual([60, 80, 100]);
  });
  it("puts ticks on local clock hours", () => {
    const start = wallTimeToInstant("2026-12-30", "10:00");
    expect(hourTicks({ start, end: start + 2 * HOUR }, 1).map((t) => formatHour(t))).toEqual(["10\u00a0AM", "11\u00a0AM", "12\u00a0PM"]);
  });
});
