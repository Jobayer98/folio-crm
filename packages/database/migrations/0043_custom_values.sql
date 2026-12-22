ALTER TABLE "companies" ADD COLUMN "custom_values" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "custom_values" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "custom_values" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "deals" ADD COLUMN "custom_values" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "companies_custom_values" ON "companies" USING gin ("custom_values" jsonb_path_ops);--> statement-breakpoint
CREATE INDEX "contacts_custom_values" ON "contacts" USING gin ("custom_values" jsonb_path_ops);--> statement-breakpoint
CREATE INDEX "leads_custom_values" ON "leads" USING gin ("custom_values" jsonb_path_ops);--> statement-breakpoint
CREATE INDEX "deals_custom_values" ON "deals" USING gin ("custom_values" jsonb_path_ops);--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_custom_values" CHECK (jsonb_typeof("companies"."custom_values") = 'object' and octet_length("companies"."custom_values"::text) <= 131072);--> statement-breakpoint
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_custom_values" CHECK (jsonb_typeof("contacts"."custom_values") = 'object' and octet_length("contacts"."custom_values"::text) <= 131072);--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_custom_values" CHECK (jsonb_typeof("leads"."custom_values") = 'object' and octet_length("leads"."custom_values"::text) <= 131072);--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_custom_values" CHECK (jsonb_typeof("deals"."custom_values") = 'object' and octet_length("deals"."custom_values"::text) <= 131072);