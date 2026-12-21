-- Principal kinds (B1): integrations and automation rules act alongside members and the system. Expand only: new
-- columns are added nullable and backfilled, new checks are validated before the old ones go, nothing is renamed.
ALTER TABLE "audit_logs" ADD COLUMN "actor_id" uuid;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "actor_label" text;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD COLUMN "actor_kind" text;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD COLUMN "actor_id" uuid;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD COLUMN "causation_depth" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD COLUMN "origin_run_id" uuid;--> statement-breakpoint
-- Existing events were written by a member or by the system; backfill in batches of 10,000.
DO $$
DECLARE
  done integer;
BEGIN
  LOOP
    UPDATE "outbox_events" SET "actor_kind" = CASE WHEN "actor_membership_id" IS NULL THEN 'SYSTEM' ELSE 'MEMBER' END
    WHERE "id" IN (SELECT "id" FROM "outbox_events" WHERE "actor_kind" IS NULL LIMIT 10000);
    GET DIAGNOSTICS done = ROW_COUNT;
    EXIT WHEN done = 0;
  END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE "outbox_events" ALTER COLUMN "actor_kind" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_actor_kind" CHECK ("outbox_events"."actor_kind" in ('MEMBER', 'SYSTEM', 'INTEGRATION', 'AUTOMATION'));--> statement-breakpoint
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_causation_depth" CHECK ("outbox_events"."causation_depth" >= 0);--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_kind" CHECK ("audit_logs"."actor_type" in ('MEMBER', 'SYSTEM', 'INTEGRATION', 'AUTOMATION')) NOT VALID;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_identity" CHECK (("audit_logs"."actor_type" = 'MEMBER') = ("audit_logs"."actor_membership_id" is not null)
        and ("audit_logs"."actor_type" in ('INTEGRATION', 'AUTOMATION')) = ("audit_logs"."actor_id" is not null)
        and ("audit_logs"."actor_id" is null) = ("audit_logs"."actor_label" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_label" CHECK (char_length("audit_logs"."actor_label") between 1 and 100) NOT VALID;--> statement-breakpoint
ALTER TABLE "audit_logs" VALIDATE CONSTRAINT "audit_logs_actor_kind";--> statement-breakpoint
ALTER TABLE "audit_logs" VALIDATE CONSTRAINT "audit_logs_actor_identity";--> statement-breakpoint
ALTER TABLE "audit_logs" VALIDATE CONSTRAINT "audit_logs_actor_label";--> statement-breakpoint
ALTER TABLE "audit_logs" DROP CONSTRAINT "audit_logs_actor_type";--> statement-breakpoint
ALTER TABLE "audit_logs" DROP CONSTRAINT "audit_logs_actor";
