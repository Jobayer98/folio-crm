-- The worker looks for overdue reminders of every workspace, to queue the ones whose job was lost. Under this setting,
-- which only that work uses, the application sees due Scheduled reminders and no other row of any table.
CREATE POLICY "reminders_due_job" ON "reminders" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'due-reminders' AND "status" = 'SCHEDULED' AND "remind_at" <= now());
