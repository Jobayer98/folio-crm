CREATE TABLE "mfa_challenges" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mfa_challenges_digest" CHECK ("mfa_challenges"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "mfa_challenges_expiry" CHECK ("mfa_challenges"."expires_at" > "mfa_challenges"."created_at"),
	CONSTRAINT "mfa_challenges_attempts" CHECK ("mfa_challenges"."attempts" between 0 and 5)
);
--> statement-breakpoint
CREATE TABLE "mfa_recovery_codes" (
	"user_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mfa_recovery_codes_pk" PRIMARY KEY("user_id","code_hash"),
	CONSTRAINT "mfa_recovery_codes_digest" CHECK ("mfa_recovery_codes"."code_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "user_mfa" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"secret_key_version" integer NOT NULL,
	"secret_wrapped_key" "bytea" NOT NULL,
	"secret_nonce" "bytea" NOT NULL,
	"secret_ciphertext" "bytea" NOT NULL,
	"enabled_at" timestamp with time zone,
	"last_step" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_mfa_enabled" CHECK (("user_mfa"."enabled_at" is null) = ("user_mfa"."last_step" is null))
);
--> statement-breakpoint
ALTER TABLE "user_security_events" DROP CONSTRAINT "user_security_events_kind";--> statement-breakpoint
ALTER TABLE "mfa_challenges" ADD CONSTRAINT "mfa_challenges_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mfa_recovery_codes" ADD CONSTRAINT "mfa_recovery_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_mfa" ADD CONSTRAINT "user_mfa_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mfa_challenges_user" ON "mfa_challenges" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "user_security_events" ADD CONSTRAINT "user_security_events_kind" CHECK ("user_security_events"."kind" in ('SIGNED_IN', 'SIGN_IN_FAILED', 'SIGN_IN_REFUSED', 'LOCKED', 'UNLOCKED', 'SIGNED_OUT', 'SESSION_REPLAYED', 'SESSION_ENDED', 'SESSIONS_ENDED', 'PASSWORD_RESET_REQUESTED', 'PASSWORD_RESET', 'EMAIL_VERIFIED', 'DISABLED', 'ENABLED', 'MFA_ENABLED', 'MFA_DISABLED', 'MFA_RECOVERY_USED', 'MFA_CODES_REPLACED'));