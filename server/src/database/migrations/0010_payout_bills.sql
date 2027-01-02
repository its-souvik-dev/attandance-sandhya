CREATE TABLE "payout_bills" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"day_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"job_title" text,
	"work_date" date NOT NULL,
	"minutes" integer NOT NULL,
	"work_pay" numeric(10, 2) NOT NULL,
	"food_cost" numeric(10, 2),
	"total" numeric(10, 2) NOT NULL,
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	CONSTRAINT "payout_bills_org_number_key" UNIQUE("organization_id","number"),
	CONSTRAINT "payout_bills_amounts" CHECK ("payout_bills"."work_pay" > 0 and ("payout_bills"."food_cost" is null or "payout_bills"."food_cost" > 0) and "payout_bills"."total" = "payout_bills"."work_pay" + coalesce("payout_bills"."food_cost", 0)),
	CONSTRAINT "payout_bills_cancelled" CHECK (num_nonnulls("payout_bills"."cancelled_by", "payout_bills"."cancelled_at", "payout_bills"."cancel_reason") in (0, 3))
);
--> statement-breakpoint
ALTER TABLE "payout_bills" ADD CONSTRAINT "payout_bills_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_bills" ADD CONSTRAINT "payout_bills_day_fk" FOREIGN KEY ("organization_id","day_id") REFERENCES "public"."attendance_days"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_bills" ADD CONSTRAINT "payout_bills_employee_fk" FOREIGN KEY ("organization_id","employee_id") REFERENCES "public"."employee_profiles"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_bills" ADD CONSTRAINT "payout_bills_creator_fk" FOREIGN KEY ("organization_id","created_by") REFERENCES "public"."users"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_bills" ADD CONSTRAINT "payout_bills_canceller_fk" FOREIGN KEY ("organization_id","cancelled_by") REFERENCES "public"."users"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payout_bills_one_per_day" ON "payout_bills" USING btree ("day_id") WHERE "payout_bills"."cancelled_at" is null;--> statement-breakpoint
CREATE INDEX "payout_bills_employee_idx" ON "payout_bills" USING btree ("employee_id","work_date");--> statement-breakpoint
CREATE INDEX "payout_bills_date_idx" ON "payout_bills" USING btree ("organization_id","work_date");--> statement-breakpoint
-- A bill is a record of money. The only change ever allowed is cancelling it, once.
CREATE FUNCTION guard_payout_bill() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT 1 FROM "employee_profiles" WHERE "id" = NEW."employee_id" AND "user_id" = NEW."created_by") THEN
      RAISE EXCEPTION 'nobody creates their own payout bill' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."cancelled_at" IS NULL AND NEW."cancelled_at" IS NOT NULL
    AND to_jsonb(NEW) - '{cancelled_at,cancelled_by,cancel_reason}'::text[] = to_jsonb(OLD) - '{cancelled_at,cancelled_by,cancel_reason}'::text[] THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'payout bills can only be cancelled' USING ERRCODE = 'restrict_violation';
END $$;--> statement-breakpoint
CREATE TRIGGER payout_bills_guard BEFORE INSERT OR UPDATE OR DELETE ON "payout_bills" FOR EACH ROW EXECUTE FUNCTION guard_payout_bill();--> statement-breakpoint
CREATE TRIGGER payout_bills_no_truncate BEFORE TRUNCATE ON "payout_bills" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();--> statement-breakpoint
INSERT INTO "permissions" ("key", "description") VALUES ('payouts.manage', 'Create and cancel payout bills') ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_key") SELECT "id", 'payouts.manage' FROM "roles" WHERE "key" IN ('admin', 'manager') ON CONFLICT DO NOTHING;
