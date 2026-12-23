ALTER TABLE "subscriptions" ADD COLUMN "trial_noticed_for" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "lock_noticed_for" timestamp with time zone;