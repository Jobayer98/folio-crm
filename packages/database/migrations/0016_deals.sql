CREATE TABLE "deal_contacts" (
	"workspace_id" uuid NOT NULL,
	"deal_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"relationship_label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deal_contacts_pkey" PRIMARY KEY("deal_id","contact_id"),
	CONSTRAINT "deal_contacts_label_bounds" CHECK (char_length("deal_contacts"."relationship_label") between 1 and 100 and "deal_contacts"."relationship_label" !~ '^[[:space:]]|[[:space:]]$' and "deal_contacts"."relationship_label" !~ '[[:cntrl:]]')
);
--> statement-breakpoint
CREATE TABLE "deal_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"deal_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"kind" text NOT NULL,
	"pipeline_id" uuid NOT NULL,
	"from_stage_id" uuid,
	"to_stage_id" uuid NOT NULL,
	"to_category" text NOT NULL,
	"to_probability" smallint NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"previous_amount" numeric(18, 2),
	"closing_amount" numeric(18, 2),
	"lost_reason" text,
	"changed_by_membership_id" uuid,
	"request_id" uuid,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deal_history_sequence" UNIQUE("deal_id","sequence"),
	CONSTRAINT "deal_history_sequence_positive" CHECK ("deal_history"."sequence" >= 1),
	CONSTRAINT "deal_history_kind" CHECK ("deal_history"."kind" in ('CREATED', 'AMOUNT_CHANGED', 'STAGE_CHANGED', 'WON', 'LOST', 'REOPENED')),
	CONSTRAINT "deal_history_category" CHECK ("deal_history"."to_category" in ('OPEN', 'WON', 'LOST')),
	CONSTRAINT "deal_history_probability" CHECK ("deal_history"."to_probability" between 0 and 100),
	CONSTRAINT "deal_history_amount_bounds" CHECK ("deal_history"."amount" >= 0 and "deal_history"."amount" <= 9999999999999999.99),
	CONSTRAINT "deal_history_previous_amount" CHECK (("deal_history"."kind" = 'AMOUNT_CHANGED') = ("deal_history"."previous_amount" is not null)),
	CONSTRAINT "deal_history_closing_amount" CHECK (("deal_history"."kind" in ('WON', 'LOST')) = ("deal_history"."closing_amount" is not null)),
	CONSTRAINT "deal_history_lost_reason" CHECK (("deal_history"."kind" = 'LOST') = ("deal_history"."lost_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "deals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"pipeline_id" uuid NOT NULL,
	"stage_id" uuid NOT NULL,
	"title" text NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"closing_amount" numeric(18, 2),
	"company_id" uuid,
	"owner_membership_id" uuid,
	"expected_close_date" date,
	"closed_at" timestamp with time zone,
	"lost_reason" text,
	"sort_order" bigint NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deals_tenant_key" UNIQUE("workspace_id","id"),
	CONSTRAINT "deals_title_bounds" CHECK (char_length("deals"."title") between 1 and 200 and "deals"."title" !~ '^[[:space:]]|[[:space:]]$' and "deals"."title" !~ '[[:cntrl:]]'),
	CONSTRAINT "deals_amount_bounds" CHECK ("deals"."amount" >= 0 and "deals"."amount" <= 9999999999999999.99),
	CONSTRAINT "deals_closing_amount_bounds" CHECK ("deals"."closing_amount" >= 0 and "deals"."closing_amount" <= 9999999999999999.99),
	CONSTRAINT "deals_lost_reason_bounds" CHECK (char_length("deals"."lost_reason") between 1 and 500),
	CONSTRAINT "deals_version_positive" CHECK ("deals"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "deal_contacts" ADD CONSTRAINT "deal_contacts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_contacts" ADD CONSTRAINT "deal_contacts_deal_fk" FOREIGN KEY ("workspace_id","deal_id") REFERENCES "public"."deals"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_contacts" ADD CONSTRAINT "deal_contacts_contact_fk" FOREIGN KEY ("workspace_id","contact_id") REFERENCES "public"."contacts"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_history" ADD CONSTRAINT "deal_history_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_history" ADD CONSTRAINT "deal_history_deal_fk" FOREIGN KEY ("workspace_id","deal_id") REFERENCES "public"."deals"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_history" ADD CONSTRAINT "deal_history_to_stage_fk" FOREIGN KEY ("workspace_id","pipeline_id","to_stage_id") REFERENCES "public"."pipeline_stages"("workspace_id","pipeline_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_history" ADD CONSTRAINT "deal_history_from_stage_fk" FOREIGN KEY ("workspace_id","pipeline_id","from_stage_id") REFERENCES "public"."pipeline_stages"("workspace_id","pipeline_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deal_history" ADD CONSTRAINT "deal_history_actor_fk" FOREIGN KEY ("workspace_id","changed_by_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_stage_fk" FOREIGN KEY ("workspace_id","pipeline_id","stage_id") REFERENCES "public"."pipeline_stages"("workspace_id","pipeline_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_company_fk" FOREIGN KEY ("workspace_id","company_id") REFERENCES "public"."companies"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_owner_fk" FOREIGN KEY ("workspace_id","owner_membership_id") REFERENCES "public"."workspace_memberships"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "deal_contacts_one_primary" ON "deal_contacts" USING btree ("deal_id") WHERE "deal_contacts"."is_primary";--> statement-breakpoint
CREATE INDEX "deal_contacts_contact" ON "deal_contacts" USING btree ("workspace_id","contact_id");--> statement-breakpoint
CREATE INDEX "deal_history_deal" ON "deal_history" USING btree ("workspace_id","deal_id","sequence");--> statement-breakpoint
CREATE INDEX "deals_board" ON "deals" USING btree ("workspace_id","pipeline_id","stage_id","sort_order","id") WHERE "deals"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "deals_owner" ON "deals" USING btree ("workspace_id","owner_membership_id","created_at","id");--> statement-breakpoint
CREATE INDEX "deals_company" ON "deals" USING btree ("workspace_id","company_id");--> statement-breakpoint
CREATE INDEX "deals_closed" ON "deals" USING btree ("workspace_id","closed_at") WHERE "deals"."closed_at" is not null;