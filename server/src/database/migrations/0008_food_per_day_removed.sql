ALTER TABLE "attendance_days" DROP CONSTRAINT "attendance_days_food_cost";--> statement-breakpoint
ALTER TABLE "employee_profiles" DROP CONSTRAINT "employee_profiles_food_valid";--> statement-breakpoint
ALTER TABLE "employee_profiles" DROP COLUMN "food_per_day";--> statement-breakpoint
ALTER TABLE "organizations" DROP COLUMN "food_per_day";--> statement-breakpoint
-- Zero was written by approval, not chosen by anyone. No food is now simply empty.
UPDATE "attendance_days" SET "food_cost" = NULL WHERE "food_cost" = 0;--> statement-breakpoint
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_food_cost" CHECK ("attendance_days"."food_cost" > 0);--> statement-breakpoint
INSERT INTO "permissions" ("key", "description") VALUES ('reports.export', 'Export reports') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_key") SELECT "id", 'reports.export' FROM "roles" WHERE "key" IN ('admin', 'manager') ON CONFLICT DO NOTHING;
