-- Held only the last number handed out. IDs are random now; existing ones stay as they are.
DROP TABLE "employee_code_counters" CASCADE;--> statement-breakpoint
INSERT INTO "permissions" ("key", "description") VALUES ('employees.create.team', 'Add employees to assigned teams') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_key") SELECT "id", 'employees.create.team' FROM "roles" WHERE "key" IN ('admin', 'manager') ON CONFLICT DO NOTHING;
