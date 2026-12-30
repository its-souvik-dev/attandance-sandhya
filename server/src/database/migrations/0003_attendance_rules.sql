ALTER TABLE "shift_assignments" ADD CONSTRAINT "shift_assignments_one_shift" EXCLUDE USING gist (
  "employee_id" WITH =, daterange("valid_from", "valid_to", '[)') WITH &&
);--> statement-breakpoint
CREATE TRIGGER attendance_events_append_only BEFORE UPDATE OR DELETE ON "attendance_events" FOR EACH ROW EXECUTE FUNCTION reject_change();--> statement-breakpoint
CREATE TRIGGER attendance_events_no_truncate BEFORE TRUNCATE ON "attendance_events" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();--> statement-breakpoint
CREATE TRIGGER attendance_reviews_append_only BEFORE UPDATE OR DELETE ON "attendance_reviews" FOR EACH ROW EXECUTE FUNCTION reject_change();--> statement-breakpoint
CREATE TRIGGER attendance_reviews_no_truncate BEFORE TRUNCATE ON "attendance_reviews" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();--> statement-breakpoint
-- Second barrier behind the API: nobody decides on their own day, and only the owner replies for it.
CREATE FUNCTION check_review_actor() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner uuid;
BEGIN
  SELECT p.user_id INTO owner FROM attendance_days d JOIN employee_profiles p ON p.id = d.employee_id WHERE d.id = NEW.day_id;
  IF (NEW.kind IN ('REPLIED', 'CORRECTION_REQUESTED')) <> (NEW.actor_user_id = owner) THEN
    RAISE EXCEPTION 'reviewer and owner of an attendance day must differ' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER attendance_reviews_actor BEFORE INSERT ON "attendance_reviews" FOR EACH ROW EXECUTE FUNCTION check_review_actor();--> statement-breakpoint
-- Organizations created before shifts existed get the same start as new ones.
INSERT INTO "shifts" ("organization_id", "name", "start_time", "end_time", "working_days", "is_default")
  SELECT "id", 'General', '10:00', '18:30', ARRAY[1,2,3,4,5,6]::smallint[], true FROM "organizations";--> statement-breakpoint
INSERT INTO "permissions" ("key", "description") VALUES
  ('shifts.manage', 'Create shifts and assign them'), ('attendance.approve', 'Approve or reject attendance') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_key")
  SELECT "id", CASE "key" WHEN 'admin' THEN 'shifts.manage' ELSE 'attendance.approve' END FROM "roles" WHERE "key" IN ('admin', 'manager') ON CONFLICT DO NOTHING;
