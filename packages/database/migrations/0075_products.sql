CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"unit" text NOT NULL,
	"unit_price" numeric(15, 2) NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "products_sku_shape" CHECK ("products"."sku" ~ '^[A-Za-z0-9._-]{1,40}$'),
	CONSTRAINT "products_name_bounds" CHECK (char_length("products"."name") between 1 and 200 and "products"."name" !~ '^[[:space:]]|[[:space:]]$' and "products"."name" !~ '[[:cntrl:]]'),
	CONSTRAINT "products_unit_bounds" CHECK (char_length("products"."unit") between 1 and 20 and "products"."unit" !~ '^[[:space:]]|[[:space:]]$' and "products"."unit" !~ '[[:cntrl:]]'),
	CONSTRAINT "products_description_bounds" CHECK (char_length("products"."description") between 1 and 2000 and replace("products"."description", chr(10), '') !~ '[[:cntrl:]]'),
	CONSTRAINT "products_price" CHECK ("products"."unit_price" >= 0 and "products"."unit_price" < 10000000000000)
);
--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "products_sku" ON "products" USING btree ("workspace_id",lower("sku"));--> statement-breakpoint
CREATE INDEX "products_name" ON "products" USING btree ("workspace_id",lower("name"),"id");
--> statement-breakpoint
ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "products_tenant" ON "products" TO folio_app
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- Products are archived, never deleted; only a workspace's erasure removes them.
REVOKE DELETE, TRUNCATE ON "products" FROM folio_app;
--> statement-breakpoint
CREATE POLICY "products_erasure" ON "products" TO folio_erasure
  USING ("workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid
    AND EXISTS (SELECT FROM "erasure_ledger" l
      WHERE l."workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid AND l."completed_at" IS NULL))
  WITH CHECK (false);
--> statement-breakpoint
GRANT SELECT, DELETE ON "products" TO folio_erasure;
