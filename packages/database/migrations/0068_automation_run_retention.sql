ALTER TABLE "automation_run_steps" DROP CONSTRAINT "automation_run_steps_run_fk";
--> statement-breakpoint
ALTER TABLE "automation_run_steps" ADD CONSTRAINT "automation_run_steps_run_fk" FOREIGN KEY ("workspace_id","run_id") REFERENCES "public"."automation_runs"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "automation_runs_finished_at" ON "automation_runs" USING btree ("finished_at");
--> statement-breakpoint
-- Only the daily purge deletes runs, and only finished ones past the shortest time a run is kept; their steps follow by the foreign key.
GRANT DELETE ON "automation_runs" TO folio_app;
--> statement-breakpoint
CREATE POLICY "automation_runs_delete" ON "automation_runs" AS RESTRICTIVE FOR DELETE TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired');
--> statement-breakpoint
CREATE POLICY "automation_runs_purge_read" ON "automation_runs" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND "finished_at" < now() - interval '30 days');
--> statement-breakpoint
CREATE POLICY "automation_runs_purge_delete" ON "automation_runs" FOR DELETE TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND "finished_at" < now() - interval '30 days');
