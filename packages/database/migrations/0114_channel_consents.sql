CREATE TABLE "channel_consent_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"contact_id" uuid,
	"lead_id" uuid,
	"channel" text NOT NULL,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"changed_by_membership_id" uuid,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_consent_events_one_person" CHECK (num_nonnulls("channel_consent_events"."contact_id", "channel_consent_events"."lead_id") = 1),
	CONSTRAINT "channel_consent_events_channel" CHECK ("channel_consent_events"."channel" in ('EMAIL', 'WHATSAPP')),
	CONSTRAINT "channel_consent_events_status" CHECK ("channel_consent_events"."status" in ('SUBSCRIBED', 'UNSUBSCRIBED', 'UNKNOWN')),
	CONSTRAINT "channel_consent_events_source" CHECK ("channel_consent_events"."source" in ('MEMBER', 'FORM', 'IMPORT', 'UNSUBSCRIBE_LINK', 'KEYWORD', 'BOOKING', 'MERGE', 'CONVERSION')),
	CONSTRAINT "channel_consent_events_member" CHECK ("channel_consent_events"."source" <> 'MEMBER' or "channel_consent_events"."changed_by_membership_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "channel_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"contact_id" uuid,
	"lead_id" uuid,
	"channel" text NOT NULL,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"changed_by_membership_id" uuid,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "channel_consents_one_person" CHECK (num_nonnulls("channel_consents"."contact_id", "channel_consents"."lead_id") = 1),
	CONSTRAINT "channel_consents_channel" CHECK ("channel_consents"."channel" in ('EMAIL', 'WHATSAPP')),
	CONSTRAINT "channel_consents_status" CHECK ("channel_consents"."status" in ('SUBSCRIBED', 'UNSUBSCRIBED', 'UNKNOWN')),
	CONSTRAINT "channel_consents_source" CHECK ("channel_consents"."source" in ('MEMBER', 'FORM', 'IMPORT', 'UNSUBSCRIBE_LINK', 'KEYWORD', 'BOOKING', 'MERGE', 'CONVERSION')),
	CONSTRAINT "channel_consents_member" CHECK ("channel_consents"."source" <> 'MEMBER' or "channel_consents"."changed_by_membership_id" is not null),
	CONSTRAINT "channel_consents_version_positive" CHECK ("channel_consents"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "channel_consent_events" ADD CONSTRAINT "channel_consent_events_contact_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contacts"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_consent_events" ADD CONSTRAINT "channel_consent_events_lead_fk" FOREIGN KEY ("workspace_id","lead_id") REFERENCES "public"."leads"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_consent_events" ADD CONSTRAINT "channel_consent_events_changed_by_fk" FOREIGN KEY ("workspace_id","changed_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_consents" ADD CONSTRAINT "channel_consents_contact_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contacts"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_consents" ADD CONSTRAINT "channel_consents_lead_fk" FOREIGN KEY ("workspace_id","lead_id") REFERENCES "public"."leads"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_consents" ADD CONSTRAINT "channel_consents_changed_by_fk" FOREIGN KEY ("workspace_id","changed_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "channel_consent_events_contact" ON "channel_consent_events" USING btree ("workspace_id","contact_id","changed_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "channel_consent_events"."contact_id" is not null;--> statement-breakpoint
CREATE INDEX "channel_consent_events_lead" ON "channel_consent_events" USING btree ("workspace_id","lead_id","changed_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "channel_consent_events"."lead_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_consents_contact_key" ON "channel_consents" USING btree ("workspace_id","contact_id","channel") WHERE "channel_consents"."contact_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_consents_lead_key" ON "channel_consents" USING btree ("workspace_id","lead_id","channel") WHERE "channel_consents"."lead_id" is not null;--> statement-breakpoint
-- hand-written:
ALTER TABLE "channel_consents" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "channel_consents_tenant" ON "channel_consents" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- A consent changes; it is never deleted, so that nobody loses a "no".
REVOKE DELETE, TRUNCATE ON "channel_consents" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "channel_consents_erasure" ON "channel_consents" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "channel_consents" TO folio_erasure;
--> statement-breakpoint
ALTER TABLE "channel_consent_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "channel_consent_events_tenant" ON "channel_consent_events" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- The history is only ever added to. A merge of two contacts moves entries to the contact that stays.
REVOKE UPDATE, DELETE, TRUNCATE ON "channel_consent_events" FROM folio_app;
--> statement-breakpoint
GRANT UPDATE ("contact_id") ON "channel_consent_events" TO folio_app;
--> statement-breakpoint
CREATE POLICY "channel_consent_events_erasure" ON "channel_consent_events" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "channel_consent_events" TO folio_erasure;
