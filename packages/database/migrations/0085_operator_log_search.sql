-- Ships with PostgreSQL and may be created by the owner of the migrations.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE INDEX "operator_audit_logs_names" ON "operator_audit_logs" USING gin ("operator_name" gin_trgm_ops,"resource_label" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "operator_audit_logs_resource" ON "operator_audit_logs" USING btree ("resource_id");--> statement-breakpoint
CREATE INDEX "operator_audit_logs_request" ON "operator_audit_logs" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "operator_audit_logs_ip" ON "operator_audit_logs" USING btree ("ip");