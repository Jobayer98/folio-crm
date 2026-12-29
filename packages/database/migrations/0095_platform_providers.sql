CREATE TABLE "platform_providers" (
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"provider" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"client_id" text,
	"key_version" integer,
	"wrapped_key" "bytea",
	"nonce" "bytea",
	"ciphertext" "bytea",
	"last_four" text,
	"rotated_at" timestamp with time zone,
	"tested_at" timestamp with time zone,
	"test_code" text,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_providers_id_key" UNIQUE("id"),
	CONSTRAINT "platform_providers_provider" CHECK ("platform_providers"."provider" ~ '^[a-z]+(-[a-z]+)*$' and char_length("platform_providers"."provider") <= 50),
	CONSTRAINT "platform_providers_client_id" CHECK (char_length("platform_providers"."client_id") between 1 and 255 and "platform_providers"."client_id" !~ '[[:cntrl:][:space:]]'),
	CONSTRAINT "platform_providers_secret" CHECK (num_nonnulls("platform_providers"."key_version", "platform_providers"."wrapped_key", "platform_providers"."nonce", "platform_providers"."ciphertext", "platform_providers"."rotated_at") in (0, 5)),
	CONSTRAINT "platform_providers_last_four" CHECK ("platform_providers"."last_four" is null or (char_length("platform_providers"."last_four") = 4 and "platform_providers"."key_version" is not null)),
	CONSTRAINT "platform_providers_test_code" CHECK ("platform_providers"."test_code" is null or ("platform_providers"."test_code" ~ '^[A-Z][A-Z0-9_]{0,49}$' and "platform_providers"."tested_at" is not null)),
	CONSTRAINT "platform_providers_version" CHECK ("platform_providers"."version" >= 1)
);
--> statement-breakpoint
-- The application opens the sealed secret to use it, and re-wraps it when the vault's key changes. Only the console sets it.
REVOKE ALL ON "platform_providers" FROM folio_app;
--> statement-breakpoint
GRANT SELECT, UPDATE ("key_version", "wrapped_key") ON "platform_providers" TO folio_app;
--> statement-breakpoint
-- The console can store a secret and never read one: the sealed columns are missing here.
GRANT SELECT ("id", "provider", "enabled", "client_id", "last_four", "rotated_at", "tested_at", "test_code", "version", "updated_at") ON "platform_providers" TO folio_operator;
--> statement-breakpoint
GRANT INSERT ON "platform_providers" TO folio_operator;
--> statement-breakpoint
GRANT UPDATE ("id", "enabled", "client_id", "key_version", "wrapped_key", "nonce", "ciphertext", "last_four", "rotated_at", "tested_at", "test_code", "version", "updated_at") ON "platform_providers" TO folio_operator;
