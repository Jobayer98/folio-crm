-- Rights for the daily purge (Platform §9). The periods are enforced here as well, so a mistake in the job cannot
-- remove a row early. Identity's tables have no row-level security; their periods are the job's own.

-- Under this setting, which only the purge uses, the application sees and removes expired idempotency keys of every
-- workspace and no other row of any table.
CREATE POLICY "idempotency_keys_purge_read" ON "idempotency_keys" FOR SELECT TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND "created_at" < now() - interval '24 hours');
--> statement-breakpoint
CREATE POLICY "idempotency_keys_purge" ON "idempotency_keys" FOR DELETE TO folio_app
  USING (current_setting('app.system_job', true) = 'purge-expired' AND "created_at" < now() - interval '24 hours');
--> statement-breakpoint
-- The relay role already works on these two tables across workspaces; the application still cannot delete from either.
CREATE POLICY "outbox_events_relay_purge" ON "outbox_events" FOR DELETE TO folio_relay
  USING ("status" = 'PUBLISHED' AND "published_at" < now() - interval '30 days');
--> statement-breakpoint
CREATE POLICY "processed_events_relay_purge" ON "processed_events" FOR DELETE TO folio_relay
  USING ("processed_at" < now() - interval '30 days');
--> statement-breakpoint
GRANT DELETE ON "outbox_events", "processed_events" TO folio_relay;
