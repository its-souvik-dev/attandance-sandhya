CREATE TABLE "holidays" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"date" date NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "holidays_org_date_key" UNIQUE("organization_id","date")
);
--> statement-breakpoint
CREATE TABLE "leave_days" (
	"request_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"work_date" date NOT NULL,
	"portion" numeric(2, 1) NOT NULL,
	CONSTRAINT "leave_days_request_id_work_date_pk" PRIMARY KEY("request_id","work_date"),
	CONSTRAINT "leave_days_portion_valid" CHECK ("leave_days"."portion" in (0.5, 1))
);
--> statement-breakpoint
CREATE TABLE "leave_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"half_day" text,
	"note" text,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "leave_requests_org_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "leave_requests_dates_valid" CHECK ("leave_requests"."ends_on" >= "leave_requests"."starts_on"),
	CONSTRAINT "leave_requests_half_day" CHECK ("leave_requests"."half_day" is null or ("leave_requests"."half_day" in ('FIRST', 'SECOND') and "leave_requests"."starts_on" = "leave_requests"."ends_on")),
	CONSTRAINT "leave_requests_status_valid" CHECK ("leave_requests"."status" in ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
	CONSTRAINT "leave_requests_decided" CHECK ("leave_requests"."status" not in ('APPROVED', 'REJECTED') or "leave_requests"."decided_by" is not null)
);
--> statement-breakpoint
CREATE TABLE "leave_types" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"paid" boolean NOT NULL,
	"yearly_days" numeric(4, 1),
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "leave_types_org_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "leave_types_days_valid" CHECK ("leave_types"."yearly_days" between 0 and 366 and "leave_types"."yearly_days" * 2 = trunc("leave_types"."yearly_days" * 2))
);
--> statement-breakpoint
ALTER TABLE "attendance_days" ADD COLUMN "half_day" text;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_days" ADD CONSTRAINT "leave_days_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_days" ADD CONSTRAINT "leave_days_request_fk" FOREIGN KEY ("organization_id","request_id") REFERENCES "public"."leave_requests"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_employee_fk" FOREIGN KEY ("organization_id","employee_id") REFERENCES "public"."employee_profiles"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_type_fk" FOREIGN KEY ("organization_id","type_id") REFERENCES "public"."leave_types"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_decider_fk" FOREIGN KEY ("organization_id","decided_by") REFERENCES "public"."users"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "leave_requests_review_idx" ON "leave_requests" USING btree ("organization_id","status","starts_on");--> statement-breakpoint
CREATE UNIQUE INDEX "leave_types_org_name_key" ON "leave_types" USING btree ("organization_id",lower("name"));--> statement-breakpoint
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_half_day" CHECK ("attendance_days"."half_day" in ('FIRST', 'SECOND'));