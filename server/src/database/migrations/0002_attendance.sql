CREATE TABLE "attendance_days" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"work_date" date NOT NULL,
	"shift_name" text NOT NULL,
	"shift_starts_at" timestamp with time zone NOT NULL,
	"shift_ends_at" timestamp with time zone NOT NULL,
	"opens_at" timestamp with time zone NOT NULL,
	"closes_at" timestamp with time zone NOT NULL,
	"planned_lunch_minutes" smallint NOT NULL,
	"late_grace_minutes" smallint NOT NULL,
	"early_grace_minutes" smallint NOT NULL,
	"progress" text DEFAULT 'NOT_STARTED' NOT NULL,
	"approval" text DEFAULT 'NOT_READY' NOT NULL,
	"corrected_times" jsonb,
	"approved_minutes" integer,
	"version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_days_org_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "attendance_days_employee_date_key" UNIQUE("employee_id","work_date"),
	CONSTRAINT "attendance_days_approved_minutes" CHECK (("attendance_days"."approval" = 'APPROVED') = ("attendance_days"."approved_minutes" is not null))
);
--> statement-breakpoint
CREATE TABLE "attendance_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"day_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"finalized_at" timestamp with time zone NOT NULL,
	"upload_session_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"request_id" text,
	"user_agent" text,
	"ip" "inet",
	CONSTRAINT "attendance_events_upload_session_id_unique" UNIQUE("upload_session_id"),
	CONSTRAINT "attendance_events_media_id_unique" UNIQUE("media_id"),
	CONSTRAINT "attendance_events_day_type_key" UNIQUE("day_id","event_type"),
	CONSTRAINT "attendance_events_type_valid" CHECK ("attendance_events"."event_type" in ('MORNING_CHECK_IN', 'LUNCH_CHECK_OUT', 'AFTER_LUNCH_CHECK_IN', 'FINAL_CHECK_OUT'))
);
--> statement-breakpoint
CREATE TABLE "attendance_media" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"object_key" text NOT NULL,
	"sha256" text NOT NULL,
	"bytes" integer NOT NULL,
	"width" smallint NOT NULL,
	"height" smallint NOT NULL,
	"retain_until" timestamp with time zone NOT NULL,
	"purged_at" timestamp with time zone,
	CONSTRAINT "attendance_media_object_key_unique" UNIQUE("object_key"),
	CONSTRAINT "attendance_media_org_sha_key" UNIQUE("organization_id","sha256")
);
--> statement-breakpoint
CREATE TABLE "attendance_reviews" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"day_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"kind" text NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"note" text,
	"times" jsonb,
	"minutes" integer,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "attendance_reviews_revision_key" UNIQUE("day_id","revision"),
	CONSTRAINT "attendance_reviews_note_required" CHECK ("attendance_reviews"."kind" = 'APPROVED' or length(trim("attendance_reviews"."note")) > 0)
);
--> statement-breakpoint
CREATE TABLE "attendance_upload_sessions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"day_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"sha256" text NOT NULL,
	"bytes" integer NOT NULL,
	"content_type" text NOT NULL,
	CONSTRAINT "attendance_upload_sessions_key" UNIQUE("employee_id","idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "shift_assignments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"shift_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	CONSTRAINT "shift_assignments_dates_valid" CHECK ("shift_assignments"."valid_to" is null or "shift_assignments"."valid_to" >= "shift_assignments"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "shifts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"start_time" time(0) NOT NULL,
	"end_time" time(0) NOT NULL,
	"working_days" smallint[] NOT NULL,
	"planned_lunch_minutes" smallint DEFAULT 60 NOT NULL,
	"late_grace_minutes" smallint DEFAULT 10 NOT NULL,
	"early_grace_minutes" smallint DEFAULT 10 NOT NULL,
	"opens_before_minutes" smallint DEFAULT 120 NOT NULL,
	"closes_after_minutes" smallint DEFAULT 360 NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shifts_org_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "shifts_times_differ" CHECK ("shifts"."start_time" <> "shifts"."end_time"),
	CONSTRAINT "shifts_days_valid" CHECK (cardinality("shifts"."working_days") between 1 and 7 and "shifts"."working_days" <@ array[1,2,3,4,5,6,7]::smallint[])
);
--> statement-breakpoint
ALTER TABLE "employee_profiles" ADD COLUMN "photo_notice_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_employee_fk" FOREIGN KEY ("organization_id","employee_id") REFERENCES "public"."employee_profiles"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_upload_session_id_attendance_upload_sessions_id_fk" FOREIGN KEY ("upload_session_id") REFERENCES "public"."attendance_upload_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_media_id_attendance_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."attendance_media"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_day_fk" FOREIGN KEY ("organization_id","day_id") REFERENCES "public"."attendance_days"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_media" ADD CONSTRAINT "attendance_media_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_reviews" ADD CONSTRAINT "attendance_reviews_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_reviews" ADD CONSTRAINT "attendance_reviews_day_fk" FOREIGN KEY ("organization_id","day_id") REFERENCES "public"."attendance_days"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_reviews" ADD CONSTRAINT "attendance_reviews_actor_fk" FOREIGN KEY ("organization_id","actor_user_id") REFERENCES "public"."users"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_upload_sessions" ADD CONSTRAINT "attendance_upload_sessions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_upload_sessions" ADD CONSTRAINT "attendance_upload_sessions_day_fk" FOREIGN KEY ("organization_id","day_id") REFERENCES "public"."attendance_days"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_assignments" ADD CONSTRAINT "shift_assignments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_assignments" ADD CONSTRAINT "shift_assignments_employee_fk" FOREIGN KEY ("organization_id","employee_id") REFERENCES "public"."employee_profiles"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_assignments" ADD CONSTRAINT "shift_assignments_shift_fk" FOREIGN KEY ("organization_id","shift_id") REFERENCES "public"."shifts"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attendance_days_review_idx" ON "attendance_days" USING btree ("organization_id","approval","work_date");--> statement-breakpoint
CREATE INDEX "attendance_days_open_idx" ON "attendance_days" USING btree ("closes_at") WHERE "attendance_days"."approval" = 'NOT_READY';--> statement-breakpoint
CREATE INDEX "attendance_media_retention_idx" ON "attendance_media" USING btree ("retain_until") WHERE "attendance_media"."purged_at" is null;--> statement-breakpoint
CREATE INDEX "attendance_upload_sessions_day_idx" ON "attendance_upload_sessions" USING btree ("day_id");--> statement-breakpoint
CREATE UNIQUE INDEX "shifts_org_name_key" ON "shifts" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "shifts_one_default" ON "shifts" USING btree ("organization_id") WHERE "shifts"."is_default";