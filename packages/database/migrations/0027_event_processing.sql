CREATE TABLE "event_handler_failures" (
	"event_id" uuid NOT NULL,
	"handler" text NOT NULL,
	"workspace_id" uuid,
	"attempts" smallint NOT NULL,
	"last_error_code" text NOT NULL,
	"failed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_handler_failures_pk" PRIMARY KEY("event_id","handler"),
	CONSTRAINT "event_handler_failures_handler" CHECK ("event_handler_failures"."handler" ~ '^[a-z]+[.][a-z][a-z-]{0,62}$'),
	CONSTRAINT "event_handler_failures_attempts" CHECK ("event_handler_failures"."attempts" >= 1),
	CONSTRAINT "event_handler_failures_code" CHECK ("event_handler_failures"."last_error_code" ~ '^[A-Za-z0-9_]{1,64}$')
);
--> statement-breakpoint
CREATE TABLE "processed_events" (
	"event_id" uuid NOT NULL,
	"handler" text NOT NULL,
	"workspace_id" uuid,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "processed_events_pk" PRIMARY KEY("event_id","handler"),
	CONSTRAINT "processed_events_handler" CHECK ("processed_events"."handler" ~ '^[a-z]+[.][a-z][a-z-]{0,62}$')
);
--> statement-breakpoint
CREATE INDEX "processed_events_processed_at" ON "processed_events" USING btree ("processed_at");