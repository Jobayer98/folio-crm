CREATE TABLE "user_security_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"ip" "inet",
	"device" text,
	"occurred_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "user_security_events_kind" CHECK ("user_security_events"."kind" in ('SIGNED_IN', 'SIGN_IN_FAILED', 'SIGN_IN_REFUSED', 'LOCKED', 'UNLOCKED', 'SIGNED_OUT', 'SESSION_REPLAYED', 'SESSION_ENDED', 'SESSIONS_ENDED', 'PASSWORD_RESET_REQUESTED', 'PASSWORD_RESET', 'EMAIL_VERIFIED', 'DISABLED', 'ENABLED')),
	CONSTRAINT "user_security_events_device" CHECK (char_length("user_security_events"."device") <= 300)
);
--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD COLUMN "ip" "inet";--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD COLUMN "user_agent" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "disabled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "disabled_reason" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "failed_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "last_active_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_security_events" ADD CONSTRAINT "user_security_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "user_security_events_recent" ON "user_security_events" USING btree ("user_id","occurred_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "users_registered" ON "users" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "workspace_memberships_user" ON "workspace_memberships" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_agent" CHECK (char_length("auth_sessions"."user_agent") <= 300);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_disabled" CHECK (num_nonnulls("users"."disabled_at", "users"."disabled_reason") in (0, 2) and char_length("users"."disabled_reason") between 1 and 500);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_failed_count" CHECK ("users"."failed_count" >= 0);--> statement-breakpoint
CREATE VIEW "public"."operator_user_security_events" WITH (security_invoker = true) AS (select id, user_id, kind, ip, device, occurred_at from user_security_events);--> statement-breakpoint
CREATE VIEW "public"."operator_user_sessions" WITH (security_invoker = true) AS (
  select s.family_id as id, s.user_id, s.ip, s.user_agent as device,
    (select min(f.created_at) from auth_sessions f where f.user_id = s.user_id and f.family_id = s.family_id) as started_at, s.created_at as last_seen_at
  from auth_sessions s where s.revoked_at is null and s.expires_at > statement_timestamp());--> statement-breakpoint
CREATE VIEW "public"."operator_users" WITH (security_invoker = true) AS (
  select u.id, u.name, u.normalized_email as email,
    case when u.disabled_at is not null then 'DISABLED' when u.locked_at is not null then 'LOCKED' when u.verified_at is null then 'PENDING' else 'ACTIVE' end as status,
    u.verified_at is not null as verified, u.created_at, u.last_active_at, u.locked_at, u.disabled_at, u.disabled_reason,
    (select count(*)::int from workspace_memberships m where m.user_id = u.id and m.status = 'ACTIVE') as businesses,
    (select count(*)::int from auth_sessions s where s.user_id = u.id and s.revoked_at is null and s.expires_at > statement_timestamp()) as sessions
  from users u);
--> statement-breakpoint
-- What the kept sessions still tell about people who signed in before this column.
UPDATE "users" u SET "last_active_at" = s."at" FROM (SELECT "user_id", max("created_at") AS "at" FROM "auth_sessions" GROUP BY "user_id") s WHERE s."user_id" = u."id";
--> statement-breakpoint
-- The application adds events. It cannot change or remove one.
REVOKE UPDATE, DELETE, TRUNCATE ON "user_security_events" FROM folio_app;
--> statement-breakpoint
-- Only the console's role asks these views, and it sees the columns named here: no password hash and no digest of a session.
REVOKE ALL ON "operator_users", "operator_user_sessions", "operator_user_security_events" FROM folio_app;
--> statement-breakpoint
GRANT SELECT ON "operator_users", "operator_user_sessions", "operator_user_security_events", "user_security_events" TO folio_operator;
--> statement-breakpoint
GRANT SELECT ("created_at", "last_active_at", "locked_at", "disabled_at", "disabled_reason") ON "users" TO folio_operator;
--> statement-breakpoint
GRANT SELECT ("user_id", "family_id", "ip", "user_agent", "created_at", "expires_at", "revoked_at") ON "auth_sessions" TO folio_operator;
