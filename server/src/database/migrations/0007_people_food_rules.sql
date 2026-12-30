ALTER TABLE "organizations" ADD CONSTRAINT "organizations_food_valid" CHECK ("food_per_day" >= 0);--> statement-breakpoint
-- Organizations created before managers could look after their team's records get the same roles as new ones.
INSERT INTO "permissions" ("key", "description") VALUES
  ('employees.read.team', 'See people on assigned teams'), ('employees.edit.team', 'Edit personal details of people on assigned teams') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_key")
  SELECT r."id", p.key FROM "roles" r CROSS JOIN (VALUES ('employees.read.team'), ('employees.edit.team')) AS p(key) WHERE r."key" IN ('admin', 'manager') ON CONFLICT DO NOTHING;
