CREATE TABLE "outbox_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid,
	"type" text NOT NULL,
	"version" integer NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_membership_id" uuid,
	"correlation_id" uuid,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_until" timestamp with time zone,
	"publish_attempts" integer DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone,
	CONSTRAINT "outbox_events_type" CHECK ("outbox_events"."type" ~ '^[a-z]+[.][a-z][a-z-]{0,62}$'),
	CONSTRAINT "outbox_events_version" CHECK ("outbox_events"."version" >= 1),
	CONSTRAINT "outbox_events_status" CHECK ("outbox_events"."status" in ('PENDING', 'PUBLISHED')),
	CONSTRAINT "outbox_events_published" CHECK (("outbox_events"."status" = 'PUBLISHED') = ("outbox_events"."published_at" is not null)),
	CONSTRAINT "outbox_events_attempts" CHECK ("outbox_events"."publish_attempts" >= 0),
	CONSTRAINT "outbox_events_payload_object" CHECK (jsonb_typeof("outbox_events"."payload") = 'object'),
	CONSTRAINT "outbox_events_payload_size" CHECK (octet_length("outbox_events"."payload"::text) <= 16384)
);
--> statement-breakpoint
CREATE INDEX "outbox_events_pending" ON "outbox_events" USING btree ("status","available_at");--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_close_fields" CHECK (("deals"."closed_at" is null) = ("deals"."closing_amount" is null));--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_lost_reason_closed" CHECK ("deals"."lost_reason" is null or "deals"."closed_at" is not null);