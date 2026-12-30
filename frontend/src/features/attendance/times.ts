import type { DayEvents, EventType } from "./day";

/** The dialogs only save when every time the day needs is present; this states that for the API. */
export function toAllTimes(events: DayEvents) {
  const iso = (type: EventType) => new Date(events[type]!).toISOString();
  const lunch = events.LUNCH_CHECK_OUT === undefined ? {} : { LUNCH_CHECK_OUT: iso("LUNCH_CHECK_OUT"), AFTER_LUNCH_CHECK_IN: iso("AFTER_LUNCH_CHECK_IN") };
  return { MORNING_CHECK_IN: iso("MORNING_CHECK_IN"), ...lunch, FINAL_CHECK_OUT: iso("FINAL_CHECK_OUT") };
}
