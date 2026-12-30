ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_no_overlap" EXCLUDE USING gist (
  "employee_id" WITH =, daterange("starts_on", "ends_on", '[]') WITH &&
) WHERE ("status" IN ('PENDING', 'APPROVED'));--> statement-breakpoint
-- Second barrier behind the API: nobody decides on their own leave.
CREATE FUNCTION check_leave_decider() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.decided_by IS NOT NULL AND NEW.decided_by = (SELECT user_id FROM employee_profiles WHERE id = NEW.employee_id) THEN
    RAISE EXCEPTION 'nobody decides on their own leave' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER leave_requests_decider BEFORE INSERT OR UPDATE ON "leave_requests" FOR EACH ROW EXECUTE FUNCTION check_leave_decider();--> statement-breakpoint
-- Organizations created before leave existed get the same start as new ones.
INSERT INTO "leave_types" ("organization_id", "name", "paid", "yearly_days")
  SELECT o."id", t.name, t.paid, t.days FROM "organizations" o CROSS JOIN (VALUES ('Casual leave', true, 12), ('Sick leave', true, 12), ('Unpaid leave', false, NULL)) AS t(name, paid, days);--> statement-breakpoint
INSERT INTO "permissions" ("key", "description") VALUES
  ('leave.request', 'Request leave'), ('leave.approve', 'Approve or reject leave'), ('leave.manage', 'Manage leave types and holidays') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_key")
  SELECT r."id", p.key FROM "roles" r JOIN (VALUES
    ('admin', 'leave.request'), ('admin', 'leave.approve'), ('admin', 'leave.manage'), ('manager', 'leave.request'), ('manager', 'leave.approve'), ('employee', 'leave.request')
  ) AS p(role, key) ON p.role = r."key" ON CONFLICT DO NOTHING;
