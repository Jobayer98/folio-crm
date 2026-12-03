ALTER TABLE "auth_sessions" ADD COLUMN "access_hash" text;--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_access_hash_unique" UNIQUE("access_hash");--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_access_digest" CHECK ("auth_sessions"."access_hash" ~ '^[0-9a-f]{64}$');