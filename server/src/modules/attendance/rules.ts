/** The arithmetic of a working day. Pure, so every rule here is tested without a database. */
export const EVENT_ORDER = ["MORNING_CHECK_IN", "LUNCH_CHECK_OUT", "AFTER_LUNCH_CHECK_IN", "FINAL_CHECK_OUT"] as const;
export type EventType = (typeof EVENT_ORDER)[number];
/** Which half of the day is approved leave. */
export type HalfDay = "FIRST" | "SECOND";
/** Half a day has no lunch to record, so it takes two photos instead of four. */
export const eventsFor = (halfDay: HalfDay | null): readonly EventType[] => (halfDay ? ["MORNING_CHECK_IN", "FINAL_CHECK_OUT"] : EVENT_ORDER);
/** ISO instants. */
export type Times = Partial<Record<EventType, string>>;

export const PROGRESS_AFTER = { MORNING_CHECK_IN: "WORKING_MORNING", LUNCH_CHECK_OUT: "ON_LUNCH", AFTER_LUNCH_CHECK_IN: "WORKING_AFTERNOON", FINAL_CHECK_OUT: "COMPLETED" } as const;

const MINUTE = 60_000;
const DAY = 86_400_000;

export const nextEvent = (times: Times, halfDay: HalfDay | null): EventType | null => eventsFor(halfDay).find((type) => !times[type]) ?? null;

function gap(times: Times, from: EventType, to: EventType) {
  const [start, end] = [times[from], times[to]];
  return start && end ? Date.parse(end) - Date.parse(start) : 0;
}

/** Whole minutes, rounded down once at the end so two halves never lose a minute between them. */
export const workedMinutes = (times: Times) =>
  Math.floor((times.LUNCH_CHECK_OUT || times.AFTER_LUNCH_CHECK_IN
    ? gap(times, "MORNING_CHECK_IN", "LUNCH_CHECK_OUT") + gap(times, "AFTER_LUNCH_CHECK_IN", "FINAL_CHECK_OUT")
    : gap(times, "MORNING_CHECK_IN", "FINAL_CHECK_OUT")) / MINUTE);
export const lunchMinutes = (times: Times) => Math.floor(gap(times, "LUNCH_CHECK_OUT", "AFTER_LUNCH_CHECK_IN") / MINUTE);

/** Exactly the events this day needs, each strictly later than the one before. */
export function isOrdered(times: Times, halfDay: HalfDay | null) {
  let previous = -Infinity;
  return EVENT_ORDER.every((type) => {
    if (!eventsFor(halfDay).includes(type)) return !times[type];
    const at = times[type] ? Date.parse(times[type]) : NaN;
    const later = at > previous;
    previous = at;
    return later;
  });
}

export function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  return hours === 0 ? `${minutes} min` : `${hours} h ${String(minutes % 60).padStart(2, "0")} m`;
}

type FlagInput = { shiftStartsAt: Date; shiftEndsAt: Date; plannedLunchMinutes: number; lateGraceMinutes: number; earlyGraceMinutes: number; correctedTimes: Times | null; halfDay: HalfDay | null };

/** Reasons a person should look at this day. Only a finished day without any may be approved in bulk. */
export function flagsFor(day: FlagInput, times: Times): string[] {
  const flags: string[] = [];
  const missing = eventsFor(day.halfDay).filter((type) => !times[type]).length;
  if (missing > 0) flags.push(missing === 1 ? "1 event missing" : `${missing} events missing`);
  if (times.MORNING_CHECK_IN) {
    const late = Math.floor((Date.parse(times.MORNING_CHECK_IN) - day.shiftStartsAt.getTime()) / MINUTE);
    if (late > day.lateGraceMinutes) flags.push(`${duration(late)} late`);
  }
  if (times.FINAL_CHECK_OUT) {
    const early = Math.floor((day.shiftEndsAt.getTime() - Date.parse(times.FINAL_CHECK_OUT)) / MINUTE);
    if (early > day.earlyGraceMinutes) flags.push(`Left ${duration(early)} early`);
  }
  const over = lunchMinutes(times) - day.plannedLunchMinutes;
  if (over > 0) flags.push(`Lunch ${duration(over)} over`);
  if (day.correctedTimes) flags.push("Times corrected");
  return flags;
}

function zoneOffset(at: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) - at;
}

/** A wall-clock time on a date in a zone, as an instant. */
export function instantOf(date: string, time: string, timeZone: string) {
  const asUtc = Date.parse(`${date}T${time.slice(0, 5)}:00Z`);
  const guess = asUtc - zoneOffset(asUtc, timeZone);
  return new Date(asUtc - zoneOffset(guess, timeZone));
}

export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
export const isoWeekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;

export type Shift = {
  name: string; startTime: string; endTime: string; workingDays: number[]; plannedLunchMinutes: number; lateGraceMinutes: number; earlyGraceMinutes: number;
  opensBeforeMinutes: number; closesAfterMinutes: number;
};

/** What is left of a shift when half of it is leave. The halves meet at the middle of the shift. */
export function halve<T extends { shiftStartsAt: Date; shiftEndsAt: Date; opensAt: Date; closesAt: Date }>(slot: T, halfDay: HalfDay) {
  const middle = Math.floor((slot.shiftStartsAt.getTime() + slot.shiftEndsAt.getTime()) / 2 / MINUTE) * MINUTE;
  const moved = (at: Date, from: Date) => new Date(at.getTime() + middle - from.getTime());
  return halfDay === "FIRST"
    ? { ...slot, halfDay, plannedLunchMinutes: 0, shiftStartsAt: new Date(middle), opensAt: moved(slot.opensAt, slot.shiftStartsAt) }
    : { ...slot, halfDay, plannedLunchMinutes: 0, shiftEndsAt: new Date(middle), closesAt: moved(slot.closesAt, slot.shiftEndsAt) };
}

/** The shift as it falls on one date, or null on a day off. */
export function slotOn(date: string, shift: Shift, timeZone: string) {
  if (!shift.workingDays.includes(isoWeekday(date))) return null;
  const startsAt = instantOf(date, shift.startTime, timeZone);
  const endsAt = instantOf(shift.endTime <= shift.startTime ? addDays(date, 1) : date, shift.endTime, timeZone);
  return {
    workDate: date, shiftName: shift.name, shiftStartsAt: startsAt, shiftEndsAt: endsAt,
    opensAt: new Date(startsAt.getTime() - shift.opensBeforeMinutes * MINUTE), closesAt: new Date(endsAt.getTime() + shift.closesAfterMinutes * MINUTE),
    plannedLunchMinutes: shift.plannedLunchMinutes, lateGraceMinutes: shift.lateGraceMinutes, earlyGraceMinutes: shift.earlyGraceMinutes,
    halfDay: null as HalfDay | null,
  };
}
export type Slot = NonNullable<ReturnType<typeof slotOn>>;
