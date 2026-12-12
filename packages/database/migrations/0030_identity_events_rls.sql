-- Identity's events belong to an account, not a workspace. The application may add them without a workspace; any other
-- event without one is still refused. Nothing here lets it read them back: only their own handler does, by event ID.
CREATE POLICY "outbox_events_identity" ON "outbox_events" FOR INSERT TO folio_app
  WITH CHECK ("workspace_id" IS NULL AND "type" ~ '^identity[.]');
