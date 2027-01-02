import { sql } from "drizzle-orm";
import {
  boolean, check, date, foreignKey, index, inet, integer, jsonb, numeric, pgTable, primaryKey, smallint, text, time, timestamp, unique, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";
import type { EventType, HalfDay, Times } from "../modules/attendance/rules.js";

const id = () => uuid("id").primaryKey().default(sql`uuidv7()`);
const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => at("created_at").notNull().defaultNow();
const organizationId = () => uuid("organization_id").notNull().references(() => organizations.id);

export const organizations = pgTable("organizations", {
  id: id(),
  name: text("name").notNull(),
  timeZone: text("time_zone").notNull().default("Asia/Kolkata"),
  createdAt: createdAt(),
});

export const users = pgTable("users", {
  id: id(),
  organizationId: organizationId(),
  /** What a person types to sign in: their employee ID, stored in upper case. */
  employeeCode: text("employee_code").notNull(),
  passwordHash: text("password_hash").notNull(),
  mustChangePassword: boolean("must_change_password").notNull().default(true),
  status: text("status", { enum: ["active", "deactivated", "deleted"] }).notNull().default("active"),
  createdAt: createdAt(),
  updatedAt: at("updated_at").notNull().defaultNow(),
}, (t) => [
  // Unique across organizations, because sign-in has only the employee ID to go on.
  uniqueIndex("users_employee_code_key").on(t.employeeCode),
  unique("users_org_id_key").on(t.organizationId, t.id),
  check("users_employee_code_format", sql`${t.employeeCode} ~ '^[A-Z0-9][A-Z0-9_-]{1,31}$'`),
  check("users_status_valid", sql`${t.status} in ('active', 'deactivated', 'deleted')`),
]);

export const employeeProfiles = pgTable("employee_profiles", {
  id: id(),
  organizationId: organizationId(),
  userId: uuid("user_id").notNull().unique(),
  fullName: text("full_name").notNull(),
  jobTitle: text("job_title"),
  joinedOn: date("joined_on").notNull(),
  /** When they read what attendance photos are for. Nothing can be recorded before that. */
  photoNoticeAt: at("photo_notice_at"),
  phone: text("phone"),
  email: text("email"),
  dateOfBirth: date("date_of_birth"),
  address: text("address"),
  emergencyName: text("emergency_name"),
  emergencyPhone: text("emergency_phone"),
  createdAt: createdAt(),
}, (t) => [
  unique("employee_profiles_org_id_key").on(t.organizationId, t.id),
  foreignKey({ name: "employee_profiles_user_fk", columns: [t.organizationId, t.userId], foreignColumns: [users.organizationId, users.id] }),
  index("employee_profiles_name_idx").on(t.organizationId, t.fullName),
]);

export const permissions = pgTable("permissions", { key: text("key").primaryKey(), description: text("description").notNull() });

export const roles = pgTable("roles", {
  id: id(),
  organizationId: organizationId(),
  key: text("key").notNull(),
  name: text("name").notNull(),
  /** Which of the three panels this role signs in to. */
  panel: text("panel", { enum: ["admin", "manager", "employee"] }).notNull(),
}, (t) => [
  unique("roles_org_id_key").on(t.organizationId, t.id),
  unique("roles_org_key_key").on(t.organizationId, t.key),
  check("roles_panel_valid", sql`${t.panel} in ('admin', 'manager', 'employee')`),
]);

export const rolePermissions = pgTable("role_permissions", {
  roleId: uuid("role_id").notNull().references(() => roles.id, { onDelete: "cascade" }),
  permissionKey: text("permission_key").notNull().references(() => permissions.key),
}, (t) => [primaryKey({ columns: [t.roleId, t.permissionKey] })]);

export const userRoles = pgTable("user_roles", {
  organizationId: organizationId(),
  /** One role per person, so nobody ever belongs to two panels. */
  userId: uuid("user_id").primaryKey(),
  roleId: uuid("role_id").notNull(),
}, (t) => [
  foreignKey({ name: "user_roles_user_fk", columns: [t.organizationId, t.userId], foreignColumns: [users.organizationId, users.id] }),
  foreignKey({ name: "user_roles_role_fk", columns: [t.organizationId, t.roleId], foreignColumns: [roles.organizationId, roles.id] }),
]);

export const teams = pgTable("teams", {
  id: id(),
  organizationId: organizationId(),
  name: text("name").notNull(),
  createdAt: createdAt(),
}, (t) => [
  unique("teams_org_id_key").on(t.organizationId, t.id),
  uniqueIndex("teams_org_name_key").on(t.organizationId, sql`lower(${t.name})`),
]);

/** Dated, so a manager keeps seeing the days when someone was on their team. valid_to is exclusive. */
export const teamMemberships = pgTable("team_memberships", {
  id: id(),
  organizationId: organizationId(),
  teamId: uuid("team_id").notNull(),
  employeeId: uuid("employee_id").notNull(),
  kind: text("kind", { enum: ["member", "manager"] }).notNull(),
  validFrom: date("valid_from").notNull(),
  validTo: date("valid_to"),
}, (t) => [
  foreignKey({ name: "team_memberships_team_fk", columns: [t.organizationId, t.teamId], foreignColumns: [teams.organizationId, teams.id] }),
  foreignKey({ name: "team_memberships_employee_fk", columns: [t.organizationId, t.employeeId], foreignColumns: [employeeProfiles.organizationId, employeeProfiles.id] }),
  index("team_memberships_team_idx").on(t.teamId, t.kind),
  index("team_memberships_employee_idx").on(t.employeeId, t.kind),
  check("team_memberships_kind_valid", sql`${t.kind} in ('member', 'manager')`),
  check("team_memberships_dates_valid", sql`${t.validTo} is null or ${t.validTo} >= ${t.validFrom}`),
]);

export const authenticationSessions = pgTable("authentication_sessions", {
  id: id(),
  organizationId: organizationId(),
  userId: uuid("user_id").notNull(),
  refreshHash: text("refresh_hash").notNull(),
  previousRefreshHash: text("previous_refresh_hash"),
  rotatedAt: at("rotated_at").notNull(),
  expiresAt: at("expires_at").notNull(),
  absoluteExpiresAt: at("absolute_expires_at").notNull(),
  revokedAt: at("revoked_at"),
  revokedReason: text("revoked_reason"),
  userAgent: text("user_agent"),
  ip: inet("ip"),
  createdAt: createdAt(),
}, (t) => [
  foreignKey({ name: "authentication_sessions_user_fk", columns: [t.organizationId, t.userId], foreignColumns: [users.organizationId, users.id] }),
  index("authentication_sessions_user_idx").on(t.userId).where(sql`${t.revokedAt} is null`),
]);

/** Append-only: a trigger in the migrations rejects updates and deletes. */
export const auditLogs = pgTable("audit_logs", {
  id: id(),
  organizationId: organizationId(),
  actorUserId: uuid("actor_user_id"),
  action: text("action").notNull(),
  targetType: text("target_type"),
  targetId: uuid("target_id"),
  details: jsonb("details").notNull().default({}),
  requestId: text("request_id"),
  ip: inet("ip"),
  createdAt: createdAt(),
}, (t) => [index("audit_logs_org_time_idx").on(t.organizationId, t.createdAt), index("audit_logs_org_id_idx").on(t.organizationId, t.id)]);

export const shifts = pgTable("shifts", {
  id: id(),
  organizationId: organizationId(),
  name: text("name").notNull(),
  startTime: time("start_time", { precision: 0 }).notNull(),
  /** Earlier than the start means the shift ends the next day. */
  endTime: time("end_time", { precision: 0 }).notNull(),
  /** ISO weekdays, Monday is 1. */
  workingDays: smallint("working_days").array().notNull(),
  plannedLunchMinutes: smallint("planned_lunch_minutes").notNull().default(60),
  lateGraceMinutes: smallint("late_grace_minutes").notNull().default(10),
  earlyGraceMinutes: smallint("early_grace_minutes").notNull().default(10),
  opensBeforeMinutes: smallint("opens_before_minutes").notNull().default(120),
  closesAfterMinutes: smallint("closes_after_minutes").notNull().default(360),
  /** Followed by everyone without a shift of their own. */
  isDefault: boolean("is_default").notNull().default(false),
  createdAt: createdAt(),
}, (t) => [
  unique("shifts_org_id_key").on(t.organizationId, t.id),
  uniqueIndex("shifts_org_name_key").on(t.organizationId, sql`lower(${t.name})`),
  uniqueIndex("shifts_one_default").on(t.organizationId).where(sql`${t.isDefault}`),
  check("shifts_times_differ", sql`${t.startTime} <> ${t.endTime}`),
  check("shifts_days_valid", sql`cardinality(${t.workingDays}) between 1 and 7 and ${t.workingDays} <@ array[1,2,3,4,5,6,7]::smallint[]`),
]);

export const shiftAssignments = pgTable("shift_assignments", {
  id: id(),
  organizationId: organizationId(),
  employeeId: uuid("employee_id").notNull(),
  shiftId: uuid("shift_id").notNull(),
  validFrom: date("valid_from").notNull(),
  validTo: date("valid_to"),
}, (t) => [
  foreignKey({ name: "shift_assignments_employee_fk", columns: [t.organizationId, t.employeeId], foreignColumns: [employeeProfiles.organizationId, employeeProfiles.id] }),
  foreignKey({ name: "shift_assignments_shift_fk", columns: [t.organizationId, t.shiftId], foreignColumns: [shifts.organizationId, shifts.id] }),
  check("shift_assignments_dates_valid", sql`${t.validTo} is null or ${t.validTo} >= ${t.validFrom}`),
]);

/** One person's working day. It copies the shift it started under, so later shift edits never rewrite it. */
export const attendanceDays = pgTable("attendance_days", {
  id: id(),
  organizationId: organizationId(),
  employeeId: uuid("employee_id").notNull(),
  /** The date the shift starts, also for a shift that runs past midnight. */
  workDate: date("work_date").notNull(),
  shiftName: text("shift_name").notNull(),
  shiftStartsAt: at("shift_starts_at").notNull(),
  shiftEndsAt: at("shift_ends_at").notNull(),
  opensAt: at("opens_at").notNull(),
  closesAt: at("closes_at").notNull(),
  plannedLunchMinutes: smallint("planned_lunch_minutes").notNull(),
  lateGraceMinutes: smallint("late_grace_minutes").notNull(),
  earlyGraceMinutes: smallint("early_grace_minutes").notNull(),
  /** The half spent on approved leave. Such a day has two events instead of four. */
  halfDay: text("half_day").$type<HalfDay>(),
  progress: text("progress", { enum: ["NOT_STARTED", "WORKING_MORNING", "ON_LUNCH", "WORKING_AFTERNOON", "COMPLETED", "INCOMPLETE"] }).notNull().default("NOT_STARTED"),
  approval: text("approval", { enum: ["NOT_READY", "PENDING", "APPROVED", "REJECTED", "CLARIFICATION"] }).notNull().default("NOT_READY"),
  /** Set by a correction. The recorded events stay as they were. */
  correctedTimes: jsonb("corrected_times").$type<Times>(),
  approvedMinutes: integer("approved_minutes"),
  /** Added by a manager or admin when this day needs one. */
  foodCost: numeric("food_cost", { precision: 10, scale: 2, mode: "number" }),
  /** Raised by every review step, so nobody decides on something that changed under them. */
  version: integer("version").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [
  unique("attendance_days_org_id_key").on(t.organizationId, t.id),
  unique("attendance_days_employee_date_key").on(t.employeeId, t.workDate),
  foreignKey({ name: "attendance_days_employee_fk", columns: [t.organizationId, t.employeeId], foreignColumns: [employeeProfiles.organizationId, employeeProfiles.id] }),
  index("attendance_days_review_idx").on(t.organizationId, t.approval, t.workDate),
  index("attendance_days_open_idx").on(t.closesAt).where(sql`${t.approval} = 'NOT_READY'`),
  check("attendance_days_half_day", sql`${t.halfDay} in ('FIRST', 'SECOND')`),
  check("attendance_days_food_cost", sql`${t.foodCost} > 0`),
  check("attendance_days_approved_minutes", sql`(${t.approval} = 'APPROVED') = (${t.approvedMinutes} is not null)`),
]);

/** An accepted photo on its way to storage. issued_at becomes the attendance time, so a slow upload makes nobody late. */
export const attendanceUploadSessions = pgTable("attendance_upload_sessions", {
  id: id(),
  organizationId: organizationId(),
  dayId: uuid("day_id").notNull(),
  employeeId: uuid("employee_id").notNull(),
  eventType: text("event_type").$type<EventType>().notNull(),
  idempotencyKey: uuid("idempotency_key").notNull(),
  issuedAt: at("issued_at").notNull(),
  expiresAt: at("expires_at").notNull(),
  sha256: text("sha256").notNull(),
  bytes: integer("bytes").notNull(),
  contentType: text("content_type", { enum: ["image/webp", "image/jpeg"] }).notNull(),
}, (t) => [
  unique("attendance_upload_sessions_key").on(t.employeeId, t.idempotencyKey),
  foreignKey({ name: "attendance_upload_sessions_day_fk", columns: [t.organizationId, t.dayId], foreignColumns: [attendanceDays.organizationId, attendanceDays.id] }),
  index("attendance_upload_sessions_day_idx").on(t.dayId),
]);

export const attendanceMedia = pgTable("attendance_media", {
  id: id(),
  organizationId: organizationId(),
  objectKey: text("object_key").notNull().unique(),
  sha256: text("sha256").notNull(),
  bytes: integer("bytes").notNull(),
  width: smallint("width").notNull(),
  height: smallint("height").notNull(),
  retainUntil: at("retain_until").notNull(),
  purgedAt: at("purged_at"),
}, (t) => [
  unique("attendance_media_org_sha_key").on(t.organizationId, t.sha256),
  index("attendance_media_retention_idx").on(t.retainUntil).where(sql`${t.purgedAt} is null`),
]);

/** Append-only: a trigger rejects updates and deletes. */
export const attendanceEvents = pgTable("attendance_events", {
  id: id(),
  organizationId: organizationId(),
  dayId: uuid("day_id").notNull(),
  eventType: text("event_type").$type<EventType>().notNull(),
  occurredAt: at("occurred_at").notNull(),
  finalizedAt: at("finalized_at").notNull(),
  uploadSessionId: uuid("upload_session_id").notNull().unique().references(() => attendanceUploadSessions.id),
  mediaId: uuid("media_id").notNull().unique().references(() => attendanceMedia.id),
  requestId: text("request_id"),
  userAgent: text("user_agent"),
  ip: inet("ip"),
}, (t) => [
  unique("attendance_events_day_type_key").on(t.dayId, t.eventType),
  foreignKey({ name: "attendance_events_day_fk", columns: [t.organizationId, t.dayId], foreignColumns: [attendanceDays.organizationId, attendanceDays.id] }),
  check("attendance_events_type_valid", sql`${t.eventType} in ('MORNING_CHECK_IN', 'LUNCH_CHECK_OUT', 'AFTER_LUNCH_CHECK_IN', 'FINAL_CHECK_OUT')`),
]);

/** Everything said and decided about a day, numbered. Append-only, and a trigger rejects deciding on one's own day. */
export const attendanceReviews = pgTable("attendance_reviews", {
  id: id(),
  organizationId: organizationId(),
  dayId: uuid("day_id").notNull(),
  revision: integer("revision").notNull(),
  kind: text("kind", { enum: ["APPROVED", "REJECTED", "ASKED", "CORRECTED", "REPLIED", "CORRECTION_REQUESTED"] }).notNull(),
  actorUserId: uuid("actor_user_id").notNull(),
  note: text("note"),
  times: jsonb("times").$type<Times>(),
  minutes: integer("minutes"),
  createdAt: at("created_at").notNull(),
}, (t) => [
  unique("attendance_reviews_revision_key").on(t.dayId, t.revision),
  foreignKey({ name: "attendance_reviews_day_fk", columns: [t.organizationId, t.dayId], foreignColumns: [attendanceDays.organizationId, attendanceDays.id] }),
  foreignKey({ name: "attendance_reviews_actor_fk", columns: [t.organizationId, t.actorUserId], foreignColumns: [users.organizationId, users.id] }),
  check("attendance_reviews_note_required", sql`${t.kind} = 'APPROVED' or length(trim(${t.note})) > 0`),
]);

/** Days when nobody is scheduled. */
export const holidays = pgTable("holidays", {
  id: id(),
  organizationId: organizationId(),
  date: date("date").notNull(),
  name: text("name").notNull(),
}, (t) => [unique("holidays_org_date_key").on(t.organizationId, t.date)]);

export const leaveTypes = pgTable("leave_types", {
  id: id(),
  organizationId: organizationId(),
  name: text("name").notNull(),
  paid: boolean("paid").notNull(),
  /** Days per calendar year. Null means no limit. */
  yearlyDays: numeric("yearly_days", { precision: 4, scale: 1, mode: "number" }),
  /** Inactive types stay on old requests but can't be chosen any more. */
  active: boolean("active").notNull().default(true),
}, (t) => [
  unique("leave_types_org_id_key").on(t.organizationId, t.id),
  uniqueIndex("leave_types_org_name_key").on(t.organizationId, sql`lower(${t.name})`),
  check("leave_types_days_valid", sql`${t.yearlyDays} between 0 and 366 and ${t.yearlyDays} * 2 = trunc(${t.yearlyDays} * 2)`),
]);

/** The migrations add: no two open requests of one person may overlap, and nobody decides on their own. */
export const leaveRequests = pgTable("leave_requests", {
  id: id(),
  organizationId: organizationId(),
  employeeId: uuid("employee_id").notNull(),
  typeId: uuid("type_id").notNull(),
  startsOn: date("starts_on").notNull(),
  /** Inclusive. */
  endsOn: date("ends_on").notNull(),
  halfDay: text("half_day").$type<HalfDay>(),
  note: text("note"),
  status: text("status", { enum: ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] }).notNull().default("PENDING"),
  decidedBy: uuid("decided_by"),
  decidedAt: at("decided_at"),
  /** Why it was rejected, or why a reviewer cancelled it after approval. */
  decisionNote: text("decision_note"),
  version: integer("version").notNull().default(0),
  createdAt: at("created_at").notNull(),
}, (t) => [
  unique("leave_requests_org_id_key").on(t.organizationId, t.id),
  foreignKey({ name: "leave_requests_employee_fk", columns: [t.organizationId, t.employeeId], foreignColumns: [employeeProfiles.organizationId, employeeProfiles.id] }),
  foreignKey({ name: "leave_requests_type_fk", columns: [t.organizationId, t.typeId], foreignColumns: [leaveTypes.organizationId, leaveTypes.id] }),
  foreignKey({ name: "leave_requests_decider_fk", columns: [t.organizationId, t.decidedBy], foreignColumns: [users.organizationId, users.id] }),
  index("leave_requests_review_idx").on(t.organizationId, t.status, t.startsOn),
  check("leave_requests_dates_valid", sql`${t.endsOn} >= ${t.startsOn}`),
  check("leave_requests_half_day", sql`${t.halfDay} is null or (${t.halfDay} in ('FIRST', 'SECOND') and ${t.startsOn} = ${t.endsOn})`),
  check("leave_requests_status_valid", sql`${t.status} in ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')`),
  check("leave_requests_decided", sql`${t.status} not in ('APPROVED', 'REJECTED') or ${t.decidedBy} is not null`),
]);

/** The shift days a request covers, fixed when it is made, so later shift edits never change a balance. Holidays are left out when counting. */
export const leaveDays = pgTable("leave_days", {
  requestId: uuid("request_id").notNull(),
  organizationId: organizationId(),
  workDate: date("work_date").notNull(),
  portion: numeric("portion", { precision: 2, scale: 1, mode: "number" }).notNull(),
}, (t) => [
  primaryKey({ columns: [t.requestId, t.workDate] }),
  foreignKey({ name: "leave_days_request_fk", columns: [t.organizationId, t.requestId], foreignColumns: [leaveRequests.organizationId, leaveRequests.id] }),
  check("leave_days_portion_valid", sql`${t.portion} in (0.5, 1)`),
]);

/** What someone is paid for one approved day. It copies what it was based on, and is never edited: a wrong one is cancelled and made again. */
export const payoutBills = pgTable("payout_bills", {
  id: id(),
  organizationId: organizationId(),
  /** Counts up within the company, without gaps. */
  number: integer("number").notNull(),
  dayId: uuid("day_id").notNull(),
  employeeId: uuid("employee_id").notNull(),
  fullName: text("full_name").notNull(),
  jobTitle: text("job_title"),
  workDate: date("work_date").notNull(),
  minutes: integer("minutes").notNull(),
  workPay: numeric("work_pay", { precision: 10, scale: 2, mode: "number" }).notNull(),
  foodCost: numeric("food_cost", { precision: 10, scale: 2, mode: "number" }),
  total: numeric("total", { precision: 10, scale: 2, mode: "number" }).notNull(),
  note: text("note"),
  createdBy: uuid("created_by").notNull(),
  createdAt: at("created_at").notNull(),
  cancelledBy: uuid("cancelled_by"),
  cancelledAt: at("cancelled_at"),
  cancelReason: text("cancel_reason"),
}, (t) => [
  unique("payout_bills_org_number_key").on(t.organizationId, t.number),
  uniqueIndex("payout_bills_one_per_day").on(t.dayId).where(sql`${t.cancelledAt} is null`),
  foreignKey({ name: "payout_bills_day_fk", columns: [t.organizationId, t.dayId], foreignColumns: [attendanceDays.organizationId, attendanceDays.id] }),
  foreignKey({ name: "payout_bills_employee_fk", columns: [t.organizationId, t.employeeId], foreignColumns: [employeeProfiles.organizationId, employeeProfiles.id] }),
  foreignKey({ name: "payout_bills_creator_fk", columns: [t.organizationId, t.createdBy], foreignColumns: [users.organizationId, users.id] }),
  foreignKey({ name: "payout_bills_canceller_fk", columns: [t.organizationId, t.cancelledBy], foreignColumns: [users.organizationId, users.id] }),
  index("payout_bills_employee_idx").on(t.employeeId, t.workDate),
  index("payout_bills_date_idx").on(t.organizationId, t.workDate),
  check("payout_bills_amounts", sql`${t.workPay} > 0 and (${t.foodCost} is null or ${t.foodCost} > 0) and ${t.total} = ${t.workPay} + coalesce(${t.foodCost}, 0)`),
  check("payout_bills_cancelled", sql`num_nonnulls(${t.cancelledBy}, ${t.cancelledAt}, ${t.cancelReason}) in (0, 3)`),
]);
