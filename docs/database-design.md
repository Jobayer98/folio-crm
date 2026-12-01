# Database design
UUID PK, timestamptz created_at/updated_at where mutable, workspace_id NOT NULL for tenant records, unique(workspace_id,id) for composite references. Money numeric(18,2) nonnegative. Explicit archive timestamps for business entities; append-only history/audit. Migrations only in owning milestone. All tenant FKs include workspace_id; use restrictive deletes unless join-only cleanup explicitly safe.
| Milestone | Table | Essential fields beyond common IDs |
|---|---|---|
| M02 | users | normalized_email unique, password_hash, name, verified_at |
| M02 | auth_sessions | user_id, family_id, refresh_hash unique, expires_at, revoked_at, replaced_by |
| M02 | password_reset_tokens, email_verification_tokens | user_id, token_hash unique, expires_at, consumed_at |
| M03 | workspaces | name, currency, timezone |
| M03 | workspace_memberships | user_id, role, status; unique workspace/user |
| M03 | teams, team_members | name; team_id, membership_id, is_manager; unique team/member |
| M03 | invitations | email, role, token_hash, expires_at, status, invited_by |
| M03 | audit_logs | actor_membership_id nullable for system, action, entity_type/id, redacted changes JSONB |
| M04 | companies | name, domain, industry, phone, website, address, owner_membership_id, archived_at |
| M04 | contacts | company_id nullable, first/last_name, email, normalized_email, phone, job_title, owner, archived_at |
| M04 | leads | first/last_name, email, phone, company_name, source, status, owner, disqualification_reason, converted_at, converted_contact/company/deal IDs |
| M05 | pipelines, pipeline_stages | name, archived_at; pipeline_id, name, category, position, probability, archived_at |
| M05 | deals | pipeline_id, stage_id, company_id nullable, title, amount, owner, expected_close_date, closed_at, closing_amount, lost_reason, version, sort_order, archived_at |
| M05 | deal_contacts | deal_id, contact_id, relationship_role, is_primary |
| M05 | deal_stage_history | deal_id, from_stage_id nullable, to_stage_id, changed_by, changed_at, sequence, closing_category/amount/reason snapshot |
| M05 | idempotency_keys | actor, operation, key, fingerprint, result JSONB; unique scoped key |
| M05 | outbox_events | type, payload JSONB, status, attempts, available_at, lease_until, published_at |
| M06 | activities | type, subject, description, occurred_at, created_by, four nullable target FKs |
| M06 | tasks | title, description, assigned_to, due_at, priority, status, completed_at, four target FKs |
| M06 | reminders | task_id, remind_at, generation, status, sent_at, attempts |
| M07 | processed_events | event_id, handler, processed_at; unique event/handler |

Add lead converted FKs in M05 after deals exist. Contact partial unique(workspace_id,normalized_email) WHERE archived_at IS NULL AND normalized_email IS NOT NULL. Deal contacts unique pair and partial unique primary per deal. Stage composite unique(workspace_id,pipeline_id,id) and matching deal FK. Activity/task CHECK num_nonnulls(lead_id,contact_id,company_id,deal_id)=1. History unique deal/sequence for deterministic order. Onboarding task unique source deal for automation (nullable source field added M07). Stage minimum and active membership validated transactionally. RLS on tenant tables, including join tables; bootstrap exception as architecture specifies.
## Index candidates
Leads workspace/status/created_at/id; contacts normalized email; deals workspace/pipeline/stage/sort_order/id active partial; deals workspace/owner/created_at/id; tasks workspace/assignee/due_at; history workspace/deal/sequence; pending reminders remind_at; outbox available_at pending. Add search GIN/trigram indexes in M08 based on plans. No redundant indexes on unique keys. Verify EXPLAIN ANALYZE BUFFERS on seeded nonproduction data.


## Cross-cutting standards update
Apply durable bounds and normalization in validation-standards.md; numeric scale validated before insertion. No custom field tables or JSONB value columns in MVP.
