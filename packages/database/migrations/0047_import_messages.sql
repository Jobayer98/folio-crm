ALTER TABLE "import_rows" ADD COLUMN "error_message" text;--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_error_message" CHECK ("import_rows"."error_message" is null or char_length("import_rows"."error_message") <= 500);--> statement-breakpoint
-- System jobs for Data transfer, each seeing only the rows it may change. The daily purge cancels validated jobs left
-- for 7 days (BR-DAT-002) and clears staged cells 7 days after a job ends (BR-DAT-010); recovery finds jobs whose
-- processing stopped. An updated row must still pass the read policy, so the read policies also admit the state each
-- update leaves (a swept job is CANCELLED with its old updated_at; purged rows and jobs have no cells left).
CREATE POLICY "import_jobs_sweep_read" ON "import_jobs" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND (
    ("status" IN ('VALIDATED', 'CANCELLED') AND "updated_at" < now() - interval '7 days')
    OR ("status" IN ('COMPLETED', 'CANCELLED') AND "finished_at" < now() - interval '7 days')));
--> statement-breakpoint
CREATE POLICY "import_jobs_sweep_write" ON "import_jobs" FOR UPDATE TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND (
    ("status" = 'VALIDATED' AND "updated_at" < now() - interval '7 days')
    OR ("status" IN ('COMPLETED', 'CANCELLED') AND "cells_purged_at" IS NULL AND "finished_at" < now() - interval '7 days')))
  WITH CHECK (current_setting('app.system_job', true) = 'purge-expired' AND ("status" = 'CANCELLED' OR "cells_purged_at" IS NOT NULL));
--> statement-breakpoint
CREATE POLICY "import_rows_purge_read" ON "import_rows" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND EXISTS (
    SELECT 1 FROM "import_jobs" j WHERE j."workspace_id" = "import_rows"."workspace_id" AND j."id" = "import_rows"."job_id"
      AND j."status" IN ('COMPLETED', 'CANCELLED') AND j."finished_at" < now() - interval '7 days'));
--> statement-breakpoint
CREATE POLICY "import_rows_purge_write" ON "import_rows" FOR UPDATE TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND "cells" IS NOT NULL AND EXISTS (
    SELECT 1 FROM "import_jobs" j WHERE j."workspace_id" = "import_rows"."workspace_id" AND j."id" = "import_rows"."job_id"
      AND j."status" IN ('COMPLETED', 'CANCELLED') AND j."finished_at" < now() - interval '7 days'))
  WITH CHECK (current_setting('app.system_job', true) = 'purge-expired' AND "cells" IS NULL AND "error_message" IS NULL);
--> statement-breakpoint
CREATE POLICY "import_jobs_recovery_read" ON "import_jobs" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'import-recovery' AND "status" IN ('VALIDATING', 'COMMITTING')
    AND "updated_at" < now() - interval '10 minutes');
