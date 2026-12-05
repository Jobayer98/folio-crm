CREATE TABLE "idempotency_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid,
	"scope_kind" text NOT NULL,
	"scope_id" uuid NOT NULL,
	"operation" text NOT NULL,
	"key" text NOT NULL,
	"fingerprint" char(64) NOT NULL,
	"response_status" smallint NOT NULL,
	"response_body" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idempotency_keys_scope_operation_key" UNIQUE("scope_kind","scope_id","operation","key"),
	CONSTRAINT "idempotency_keys_scope_kind" CHECK ("idempotency_keys"."scope_kind" in ('USER', 'MEMBERSHIP')),
	CONSTRAINT "idempotency_keys_workspace_scope" CHECK (("idempotency_keys"."workspace_id" is null) = ("idempotency_keys"."scope_kind" = 'USER')),
	CONSTRAINT "idempotency_keys_operation" CHECK ("idempotency_keys"."operation" ~ '^[A-Za-z][A-Za-z0-9]{0,63}$'),
	CONSTRAINT "idempotency_keys_key" CHECK ("idempotency_keys"."key" ~ '^[A-Za-z0-9_-]{1,64}$'),
	CONSTRAINT "idempotency_keys_fingerprint" CHECK ("idempotency_keys"."fingerprint" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "idempotency_keys_status" CHECK ("idempotency_keys"."response_status" between 100 and 599)
);
--> statement-breakpoint
CREATE TABLE "workspace_memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"deactivated_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_memberships_one_per_user" UNIQUE("workspace_id","user_id"),
	CONSTRAINT "workspace_memberships_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "workspace_memberships_role" CHECK ("workspace_memberships"."role" in ('OWNER', 'ADMIN', 'MANAGER', 'REP')),
	CONSTRAINT "workspace_memberships_status" CHECK ("workspace_memberships"."status" in ('ACTIVE', 'DEACTIVATED')),
	CONSTRAINT "workspace_memberships_deactivation" CHECK (("workspace_memberships"."status" = 'DEACTIVATED') = ("workspace_memberships"."deactivated_at" is not null)),
	CONSTRAINT "workspace_memberships_version" CHECK ("workspace_memberships"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"currency" char(3) NOT NULL,
	"timezone" text NOT NULL,
	"default_phone_region" char(2),
	"currency_locked_at" timestamp with time zone,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"erasure_requested_at" timestamp with time zone,
	"erasure_due_at" timestamp with time zone,
	"erasure_requested_by" uuid,
	"erasure_started_at" timestamp with time zone,
	"created_by_user_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspaces_name_bounds" CHECK (char_length("workspaces"."name") between 1 and 200 and "workspaces"."name" !~ '^[[:space:]]|[[:space:]]$' and "workspaces"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "workspaces_currency_code" CHECK ("workspaces"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "workspaces_timezone_bounds" CHECK (char_length("workspaces"."timezone") between 1 and 64),
	CONSTRAINT "workspaces_phone_region_code" CHECK ("workspaces"."default_phone_region" ~ '^[A-Z]{2}$'),
	CONSTRAINT "workspaces_status" CHECK ("workspaces"."status" in ('ACTIVE', 'ERASURE_REQUESTED')),
	CONSTRAINT "workspaces_erasure_state" CHECK (("workspaces"."status" = 'ACTIVE' and "workspaces"."erasure_requested_at" is null and "workspaces"."erasure_due_at" is null
        and "workspaces"."erasure_requested_by" is null and "workspaces"."erasure_started_at" is null)
        or ("workspaces"."status" = 'ERASURE_REQUESTED' and "workspaces"."erasure_requested_at" is not null and "workspaces"."erasure_due_at" is not null)),
	CONSTRAINT "workspaces_version" CHECK ("workspaces"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "workspace_memberships" ADD CONSTRAINT "workspace_memberships_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_memberships" ADD CONSTRAINT "workspace_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_memberships_active_user" ON "workspace_memberships" USING btree ("user_id") WHERE "workspace_memberships"."status" = 'ACTIVE';