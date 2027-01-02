import { formatMoney } from "@/lib/money";
import { formatCalendarDate } from "@/lib/time";
import type { AuditEntry } from "@/services/api/client";

const ACTIONS: Record<string, string> = {
  "auth.login": "Signed in", "auth.login_failed": "Sign-in failed", "auth.logout": "Signed out", "auth.password_changed": "Changed their password",
  "employee.created": "Added an account", "employee.updated": "Edited an employee", "employee.password_reset": "Set a new default password", "employee.active": "Reactivated an account", "employee.deactivated": "Deactivated an account", "employee.deleted": "Deleted an employee",
  "attendance.recorded": "Recorded attendance", "attendance.notice_accepted": "Accepted the photo notice", "attendance.photos_viewed": "Viewed photos", "attendance.approved": "Approved a day", "attendance.rejected": "Rejected a day",
  "attendance.food_changed": "Changed food cost", "attendance.exported": "Exported attendance",
  "attendance.asked": "Asked a question", "attendance.replied": "Replied to a question", "attendance.corrected": "Corrected times", "attendance.correction_requested": "Asked for a correction",
  "company.renamed": "Changed the company name",
  "payout.created": "Created a payout bill", "payout.cancelled": "Cancelled a payout bill",
  "leave.requested": "Requested leave", "leave.withdrawn": "Withdrew leave", "leave.approved": "Approved leave", "leave.rejected": "Rejected leave", "leave.cancelled": "Withdrew a leave approval",
  "leave_type.created": "Added a leave type", "leave_type.updated": "Edited a leave type", "holiday.added": "Added a holiday", "holiday.removed": "Removed a holiday",
  "team.created": "Created a team", "team.updated": "Edited a team", "shift.created": "Created a shift", "shift.updated": "Edited a shift", "food.updated": "Changed the food cost",
};
const EVENTS: Record<string, string> = { MORNING_CHECK_IN: "First in", LUNCH_CHECK_OUT: "Lunch out", AFTER_LUNCH_CHECK_IN: "Lunch in", FINAL_CHECK_OUT: "Last out" };

export const actionOf = ({ action }: Pick<AuditEntry, "action">) => ACTIONS[action] ?? action.replace(/[._]/g, " ").replace(/^./, (c) => c.toUpperCase());

type Value = string | number | null;
const show = (field: string, value: Value) => {
  if (value === null) return field === "Food per day" ? "company amount" : field === "Shift" ? "default" : "none";
  if (typeof value === "number") return formatMoney(value);
  return /^\d{4}-\d\d-\d\d$/.test(value) ? formatCalendarDate(value) : value;
};

/** What the entry was about, in one line per fact. */
export function factsOf({ details, workDate, subject, action }: Pick<AuditEntry, "details" | "workDate" | "subject" | "action">) {
  const facts: string[] = [];
  if (subject) facts.push(subject);
  if (workDate) facts.push(action === "leave.requested" || action.startsWith("leave.") ? `From ${formatCalendarDate(workDate)}` : formatCalendarDate(workDate));
  if (typeof details.event === "string") facts.push(EVENTS[details.event] ?? details.event);
  if (action === "attendance.exported" && typeof details.from === "string" && typeof details.to === "string") {
    facts.push(`${formatCalendarDate(details.from)} to ${formatCalendarDate(details.to)}`);
    if (typeof details.panel === "string") facts.push(details.panel === "manager" ? "Managers only" : "Employees only");
  }
  if (typeof details.bill === "string") facts.push(typeof details.total === "number" ? `${details.bill}, ${formatMoney(details.total)}` : details.bill);
  const changes = typeof details.changes === "object" && details.changes !== null ? (details.changes as Record<string, { from: Value; to: Value } | null>) : {};
  for (const [field, change] of Object.entries(changes)) facts.push(change ? `${field}: ${show(field, change.from)} to ${show(field, change.to)}` : `${field} changed`);
  return facts;
}
