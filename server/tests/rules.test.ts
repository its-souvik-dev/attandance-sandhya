import { describe, expect, it } from "vitest";
import { EVENT_ORDER, flagsFor, halve, isOrdered, lunchMinutes, nextEvent, slotOn, workedMinutes, type Shift, type Times } from "../src/modules/attendance/rules.js";

const ZONE = "Asia/Kolkata";
const general: Shift = { name: "General", startTime: "10:00:00", endTime: "18:30:00", workingDays: [1, 2, 3, 4, 5, 6], plannedLunchMinutes: 60, lateGraceMinutes: 10, earlyGraceMinutes: 10, opensBeforeMinutes: 120, closesAfterMinutes: 360 };
const day = (...times: string[]): Times => Object.fromEntries(EVENT_ORDER.flatMap((type, i) => (times[i] ? [[type, `2026-12-30T${times[i]}+05:30`]] : [])));

describe("working day", () => {
  it("matches the worked example in the brief: 8 h 00 m", () => {
    const times = day("10:00:00", "13:30:00", "14:00:00", "18:30:00");
    expect([workedMinutes(times), lunchMinutes(times)]).toEqual([480, 30]);
    expect(flagsFor({ ...slotOn("2026-12-30", general, ZONE)!, correctedTimes: null }, times)).toEqual([]);
  });
  it("rounds the total down once, not each half", () => expect(workedMinutes(day("10:00:30", "13:00:00", "14:00:00", "18:00:30"))).toBe(420));
  it("flags what goes beyond the grace period, not what stays within it", () => {
    const flags = (...t: string[]) => flagsFor({ ...slotOn("2026-12-30", general, ZONE)!, correctedTimes: null }, day(...t));
    expect(flags("10:10:59", "13:30:00", "14:30:00", "18:20:00")).toEqual([]);
    expect(flags("10:32:00", "13:00:00", "14:22:00", "17:30:00")).toEqual(["32 min late", "Left 1 h 00 m early", "Lunch 22 min over"]);
    expect(flags("10:00:00", "13:00:00")).toEqual(["2 events missing"]);
  });
  it("requires every time to be later than the one before", () => {
    expect(isOrdered(day("10:00:00", "13:00:00", "13:00:00", "18:00:00"), null)).toBe(false);
    expect(isOrdered(day("10:00:00", "13:00:00", "14:00:00"), null)).toBe(false);
    expect(isOrdered(day("10:00:00", "13:00:00", "14:00:00", "18:00:00"), null)).toBe(true);
  });
});

describe("shift on a date", () => {
  it("is absent on a day off", () => expect(slotOn("2027-01-03", general, ZONE)).toBeNull());
  it("keeps an overnight shift on the date it starts", () => {
    const slot = slotOn("2026-12-30", { ...general, startTime: "22:00:00", endTime: "06:00:00" }, ZONE)!;
    expect([slot.workDate, slot.shiftStartsAt.toISOString(), slot.shiftEndsAt.toISOString()]).toEqual(["2026-12-30", "2026-12-30T16:30:00.000Z", "2026-12-31T00:30:00.000Z"]);
  });
  it("follows daylight saving in zones that have it", () => {
    const slot = slotOn("2026-03-07", { ...general, startTime: "22:00:00", endTime: "06:00:00" }, "America/New_York")!;
    expect((slot.shiftEndsAt.getTime() - slot.shiftStartsAt.getTime()) / 3_600_000).toBe(7);
  });
});

describe("half a day", () => {
  const slot = slotOn("2026-12-30", general, ZONE)!;
  it("meets in the middle of the shift", () => {
    expect(halve(slot, "FIRST").shiftStartsAt).toEqual(halve(slot, "SECOND").shiftEndsAt);
    expect(halve(slot, "SECOND").shiftEndsAt.toISOString()).toBe("2026-12-30T08:45:00.000Z");
  });
  it("needs two events and has no lunch", () => {
    const times = { MORNING_CHECK_IN: "2026-12-30T10:00:00+05:30", FINAL_CHECK_OUT: "2026-12-30T14:15:00+05:30" };
    expect(nextEvent({ MORNING_CHECK_IN: times.MORNING_CHECK_IN }, "SECOND")).toBe("FINAL_CHECK_OUT");
    expect([workedMinutes(times), isOrdered(times, "SECOND"), isOrdered(times, null)]).toEqual([255, true, false]);
    expect(flagsFor({ ...halve(slot, "SECOND"), correctedTimes: null }, times)).toEqual([]);
  });
});
