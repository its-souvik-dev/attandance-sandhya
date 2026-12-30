/**
 * Display-side reading of an attendance day. The server decides what is recorded,
 * approved and paid for; this only turns server timestamps into something to draw.
 */
export const EVENT_ORDER = ["MORNING_CHECK_IN", "LUNCH_CHECK_OUT", "AFTER_LUNCH_CHECK_IN", "FINAL_CHECK_OUT"] as const;
export type EventType = (typeof EVENT_ORDER)[number];
/** Which half of the day is leave. */
export type HalfDay = "FIRST" | "SECOND" | null;
/** The events a day needs: half a day has no lunch. */
export const eventsFor = (halfDay: HalfDay): readonly EventType[] => (halfDay ? ["MORNING_CHECK_IN", "FINAL_CHECK_OUT"] : EVENT_ORDER);
export type DayEvents = Partial<Record<EventType, number>>;
/** What the server sends: ISO instants. */
export type Times = Partial<Record<EventType, string>>;
export const toEvents = (times: Times): DayEvents =>
  Object.fromEntries(EVENT_ORDER.flatMap((type) => (times[type] ? [[type, Date.parse(times[type])]] : [])));
export type Progress = "NOT_STARTED" | "WORKING_MORNING" | "ON_LUNCH" | "WORKING_AFTERNOON" | "COMPLETED";
export type Segment = { kind: "work" | "lunch"; start: number; end: number; live: boolean };

export const EVENT_COPY: Record<EventType, { action: string; done: string; formal: string }> = {
  MORNING_CHECK_IN: { action: "Start work", done: "Started work", formal: "Morning check-in" },
  LUNCH_CHECK_OUT: { action: "Start lunch break", done: "Went to lunch", formal: "Lunch check-out" },
  AFTER_LUNCH_CHECK_IN: { action: "Resume work", done: "Resumed work", formal: "After-lunch check-in" },
  FINAL_CHECK_OUT: { action: "Finish work", done: "Finished work", formal: "Final check-out" },
};

export const HALF_DAY_COPY = { FIRST: "First half on leave", SECOND: "Second half on leave" } as const;
export const formalName = (type: EventType, halfDay: HalfDay) => (!halfDay ? EVENT_COPY[type].formal : type === "MORNING_CHECK_IN" ? "Check-in" : "Check-out");

/** What someone is doing while this event is the next one. */
const BEFORE: Record<EventType, Progress> = { MORNING_CHECK_IN: "NOT_STARTED", LUNCH_CHECK_OUT: "WORKING_MORNING", AFTER_LUNCH_CHECK_IN: "ON_LUNCH", FINAL_CHECK_OUT: "WORKING_AFTERNOON" };

export function nextEvent(events: DayEvents, halfDay: HalfDay = null): EventType | null {
  return eventsFor(halfDay).find((type) => events[type] === undefined) ?? null;
}

export function progressOf(events: DayEvents, halfDay: HalfDay = null): Progress {
  const next = nextEvent(events, halfDay);
  return next === null ? "COMPLETED" : BEFORE[next];
}

export function segmentsOf(events: DayEvents, halfDay: HalfDay = null, now?: number): Segment[] {
  const segments: Segment[] = [];
  const order = eventsFor(halfDay);
  order.slice(0, -1).forEach((type, index) => {
    const start = events[type];
    if (start === undefined) return;
    const recordedEnd = events[order[index + 1]!];
    const end = recordedEnd ?? now;
    if (end === undefined || end < start) return;
    segments.push({ kind: index === 1 ? "lunch" : "work", start, end, live: recordedEnd === undefined });
  });
  return segments;
}

export function totalOf(segments: readonly Segment[], kind: Segment["kind"]) {
  return segments.reduce((sum, s) => (s.kind === kind ? sum + s.end - s.start : sum), 0);
}

/** Times must exist and strictly increase. Returns the first event that breaks the order. */
export function firstOutOfOrder(events: DayEvents, halfDay: HalfDay = null): EventType | null {
  let previous = -Infinity;
  for (const type of eventsFor(halfDay)) {
    const at = events[type];
    if (at === undefined || Number.isNaN(at) || at <= previous) return type;
    previous = at;
  }
  return null;
}
