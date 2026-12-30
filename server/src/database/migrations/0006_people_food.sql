ALTER TABLE "users" DROP CONSTRAINT "users_status_valid";--> statement-breakpoint
ALTER TABLE "attendance_days" ADD COLUMN "food_cost" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "employee_profiles" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "employee_profiles" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "employee_profiles" ADD COLUMN "date_of_birth" date;--> statement-breakpoint
ALTER TABLE "employee_profiles" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "employee_profiles" ADD COLUMN "emergency_name" text;--> statement-breakpoint
ALTER TABLE "employee_profiles" ADD COLUMN "emergency_phone" text;--> statement-breakpoint
ALTER TABLE "employee_profiles" ADD COLUMN "food_per_day" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "food_per_day" numeric(10, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "audit_logs_org_id_idx" ON "audit_logs" USING btree ("organization_id","id");--> statement-breakpoint
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_food_cost" CHECK ("attendance_days"."food_cost" is null or ("attendance_days"."food_cost" >= 0 and "attendance_days"."approval" = 'APPROVED'));--> statement-breakpoint
ALTER TABLE "employee_profiles" ADD CONSTRAINT "employee_profiles_food_valid" CHECK ("employee_profiles"."food_per_day" >= 0);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_status_valid" CHECK ("users"."status" in ('active', 'deactivated', 'deleted'));