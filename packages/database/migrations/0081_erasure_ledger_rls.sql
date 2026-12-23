-- The ledger has a workspace column, so it follows the rule for such tables: row security on, rows only through a policy.
-- Only the erasure runner uses it, and it reads every open entry before any workspace is set in its transaction, so its
-- policy is not scoped to one workspace. Its grant still leaves out DELETE; every other runtime role has no rights here.
ALTER TABLE "erasure_ledger" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "erasure_ledger_runner" ON "erasure_ledger" TO folio_erasure USING (true) WITH CHECK (true);
