import type { LeaveRequest } from "@/services/api/client";

const format = (date: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(Date.parse(`${date}T00:00:00Z`))
  // Browsers disagree on the comma after the weekday.
  .replaceAll(",", "");

/** Calendar dates have no time zone, so these never go through the clock helpers. */
export const formatDay = (date: string) => format(date, { weekday: "short", day: "numeric", month: "long" });

/** "Mon 4 to Wed 6 January 2027", saying month and year only where they differ. */
export function formatPeriod({ startsOn, endsOn, halfDay }: Pick<LeaveRequest, "startsOn" | "endsOn" | "halfDay">) {
  const last = format(endsOn, { weekday: "short", day: "numeric", month: "long", year: "numeric" });
  if (startsOn === endsOn) return halfDay ? `${last}, ${halfDay === "FIRST" ? "first half" : "second half"}` : last;
  const sameYear = startsOn.slice(0, 4) === endsOn.slice(0, 4);
  const sameMonth = sameYear && startsOn.slice(0, 7) === endsOn.slice(0, 7);
  return `${format(startsOn, { weekday: "short", day: "numeric", ...(!sameMonth && { month: "long" }), ...(!sameYear && { year: "numeric" }) })} to ${last}`;
}

export const formatDays = (days: number) => (days === 0.5 ? "Half a day" : `${days} ${days === 1 ? "day" : "days"}`);

export const LEAVE_STATUS: Record<LeaveRequest["status"], { label: string; tone: string }> = {
  PENDING: { label: "Waiting for a decision", tone: "text-muted-foreground" },
  APPROVED: { label: "Approved", tone: "text-primary" },
  REJECTED: { label: "Rejected", tone: "text-destructive" },
  CANCELLED: { label: "Withdrawn", tone: "text-muted-foreground" },
};
