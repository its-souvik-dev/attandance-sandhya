CREATE EXTENSION IF NOT EXISTS btree_gist;--> statement-breakpoint
-- A person belongs to at most one team at a time.
ALTER TABLE "team_memberships" ADD CONSTRAINT "team_memberships_one_team" EXCLUDE USING gist (
  "employee_id" WITH =, daterange("valid_from", "valid_to", '[)') WITH &&
) WHERE ("kind" = 'member');--> statement-breakpoint
-- A team has at most one manager at a time.
ALTER TABLE "team_memberships" ADD CONSTRAINT "team_memberships_one_manager" EXCLUDE USING gist (
  "team_id" WITH =, daterange("valid_from", "valid_to", '[)') WITH &&
) WHERE ("kind" = 'manager');--> statement-breakpoint
CREATE FUNCTION reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;--> statement-breakpoint
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON "audit_logs" FOR EACH ROW EXECUTE FUNCTION reject_change();--> statement-breakpoint
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON "audit_logs" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
