CREATE TABLE "auth_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"family_id" uuid NOT NULL,
	"refresh_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"replaced_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auth_sessions_refresh_hash_unique" UNIQUE("refresh_hash"),
	CONSTRAINT "auth_sessions_family_member" UNIQUE("user_id","family_id","id"),
	CONSTRAINT "auth_sessions_one_predecessor" UNIQUE("replaced_by"),
	CONSTRAINT "auth_sessions_refresh_digest" CHECK ("auth_sessions"."refresh_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "auth_sessions_expiry" CHECK ("auth_sessions"."expires_at" > "auth_sessions"."created_at"),
	CONSTRAINT "auth_sessions_revocation" CHECK ("auth_sessions"."revoked_at" >= "auth_sessions"."created_at"),
	CONSTRAINT "auth_sessions_replacement" CHECK ("auth_sessions"."replaced_by" is null or ("auth_sessions"."replaced_by" <> "auth_sessions"."id" and "auth_sessions"."revoked_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "email_verification_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_verification_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "email_verification_tokens_digest" CHECK ("email_verification_tokens"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "email_verification_tokens_expiry" CHECK ("email_verification_tokens"."expires_at" > "email_verification_tokens"."created_at"),
	CONSTRAINT "email_verification_tokens_consumption" CHECK ("email_verification_tokens"."consumed_at" >= "email_verification_tokens"."created_at" and "email_verification_tokens"."consumed_at" < "email_verification_tokens"."expires_at")
);
--> statement-breakpoint
CREATE TABLE "password_reset_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "password_reset_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "password_reset_tokens_digest" CHECK ("password_reset_tokens"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "password_reset_tokens_expiry" CHECK ("password_reset_tokens"."expires_at" > "password_reset_tokens"."created_at"),
	CONSTRAINT "password_reset_tokens_consumption" CHECK ("password_reset_tokens"."consumed_at" >= "password_reset_tokens"."created_at" and "password_reset_tokens"."consumed_at" < "password_reset_tokens"."expires_at")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"normalized_email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_normalized_email_unique" UNIQUE("normalized_email"),
	CONSTRAINT "users_email_canonical" CHECK (octet_length("users"."normalized_email") <= 254
    and "users"."normalized_email" = lower("users"."normalized_email")
    and "users"."normalized_email" ~ '^[^[:space:]@]+@[^[:space:]@]+$'),
	CONSTRAINT "users_name_bounds" CHECK (char_length("users"."name") between 1 and 200 and "users"."name" !~ '^[[:space:]]|[[:space:]]$'),
	CONSTRAINT "users_password_hash_encoded" CHECK ("users"."password_hash" ~ '^[$]argon2id[$]v=19[$]m=[0-9]+,t=[0-9]+,p=[0-9]+[$][A-Za-z0-9+/]+[$][A-Za-z0-9+/]+$')
);
--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_replacement_in_family" FOREIGN KEY ("user_id","family_id","replaced_by") REFERENCES "public"."auth_sessions"("user_id","family_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_verification_tokens" ADD CONSTRAINT "email_verification_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;