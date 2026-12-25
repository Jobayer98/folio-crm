CREATE TABLE "health_samples" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"component" text NOT NULL,
	"state" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"slot" timestamp with time zone,
	"duration_ms" integer,
	"error_code" text,
	CONSTRAINT "health_samples_slot" UNIQUE("component","slot"),
	CONSTRAINT "health_samples_component" CHECK ("health_samples"."component" in ('api', 'web', 'postgres', 'redis', 'workers', 'email', 'webhooks')),
	CONSTRAINT "health_samples_state" CHECK ("health_samples"."state" in ('OPERATIONAL', 'DEGRADED', 'DOWN')),
	CONSTRAINT "health_samples_duration" CHECK ("health_samples"."duration_ms" >= 0),
	CONSTRAINT "health_samples_code" CHECK ("health_samples"."error_code" ~ '^[A-Za-z0-9_]{1,64}$')
);
--> statement-breakpoint
CREATE TABLE "health_traffic" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"measured_at" timestamp with time zone NOT NULL,
	"requests" integer NOT NULL,
	"errors" integer NOT NULL,
	"durations" integer[] NOT NULL,
	CONSTRAINT "health_traffic_counts" CHECK ("health_traffic"."requests" > 0 and "health_traffic"."errors" between 0 and "health_traffic"."requests"),
	CONSTRAINT "health_traffic_durations" CHECK (cardinality("health_traffic"."durations") = 11)
);
--> statement-breakpoint
CREATE TABLE "incident_updates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"incident_id" uuid NOT NULL,
	"status" text NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "incident_updates_status" CHECK ("incident_updates"."status" in ('INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED')),
	CONSTRAINT "incident_updates_message" CHECK (char_length("incident_updates"."message") between 1 and 500)
);
--> statement-breakpoint
CREATE TABLE "incidents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"component" text NOT NULL,
	"title" text NOT NULL,
	"status" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "incidents_component" CHECK ("incidents"."component" in ('api', 'web', 'postgres', 'redis', 'workers', 'email', 'webhooks')),
	CONSTRAINT "incidents_status" CHECK ("incidents"."status" in ('INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED')),
	CONSTRAINT "incidents_resolved" CHECK (("incidents"."status" = 'RESOLVED') = ("incidents"."resolved_at" is not null)),
	CONSTRAINT "incidents_title" CHECK (char_length("incidents"."title") between 1 and 120)
);
--> statement-breakpoint
DROP INDEX "inbound_deliveries_resolved_key";--> statement-breakpoint
ALTER TABLE "inbound_deliveries" ADD COLUMN "replay_of" uuid;--> statement-breakpoint
ALTER TABLE "incident_updates" ADD CONSTRAINT "incident_updates_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "health_samples_recent" ON "health_samples" USING btree ("component","checked_at");--> statement-breakpoint
CREATE INDEX "health_samples_checked_at" ON "health_samples" USING btree ("checked_at");--> statement-breakpoint
CREATE INDEX "health_traffic_measured_at" ON "health_traffic" USING btree ("measured_at");--> statement-breakpoint
CREATE INDEX "incident_updates_incident" ON "incident_updates" USING btree ("incident_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "incidents_open" ON "incidents" USING btree ("component") WHERE "incidents"."resolved_at" is null;--> statement-breakpoint
CREATE INDEX "incidents_recent" ON "incidents" USING btree ("started_at","id");--> statement-breakpoint
CREATE INDEX "inbound_deliveries_recent" ON "inbound_deliveries" USING btree ("received_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "inbound_deliveries_resolved_key" ON "inbound_deliveries" USING btree ("workspace_id","source",(coalesce("target_id", '00000000-0000-0000-0000-000000000000'::uuid)),"external_id") WHERE "inbound_deliveries"."workspace_id" is not null and "inbound_deliveries"."replay_of" is null;
--> statement-breakpoint
-- Health is measured by the platform and belongs to no workspace. Only the console's role reads and writes it.
REVOKE ALL ON "health_samples", "health_traffic", "incidents", "incident_updates" FROM folio_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "health_samples", "health_traffic" TO folio_operator;
--> statement-breakpoint
GRANT SELECT, INSERT ON "incidents", "incident_updates" TO folio_operator;
--> statement-breakpoint
GRANT UPDATE ("status", "resolved_at") ON "incidents" TO folio_operator;
--> statement-breakpoint
-- What the console may see of a delivery: never its body, nor the sender's ID, which can be an address.
GRANT SELECT ("id", "workspace_id", "source", "target_id", "status", "error_code", "payload_expires_at", "received_at", "processed_at", "attempts", "replay_of")
  ON "inbound_deliveries" TO folio_operator;
--> statement-breakpoint
CREATE POLICY "inbound_deliveries_operator_read" ON "inbound_deliveries" FOR SELECT TO folio_operator USING (true);
--> statement-breakpoint
GRANT SELECT ("id", "name") ON "workspaces" TO folio_operator;
--> statement-breakpoint
CREATE POLICY "workspaces_operator_read" ON "workspaces" FOR SELECT TO folio_operator USING (true);
