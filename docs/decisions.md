# Decision log
Status: proposed baseline for owner review. These defaults resolve implementation gaps without expanding MVP.
| ID | Decision | Trade-off |
|---|---|---|
| D01 | Shared schema modular monolith | Low operational cost; strict isolation required |
| D02 | Fixed roles and membership ownership | No custom roles/sharing |
| D03 | Unique active contact email, one currency | Shared addresses and multicurrency deferred |
| D04 | Same-origin cookie auth, rotating opaque refresh | CSRF and refresh serialization required |
| D05 | Current-state reports, explicit stage probabilities | Reopening changes historical period totals |
| D06 | Once-per-deal onboarding task | Rewinning does not create another task |
| D07 | Postgres outbox + BullMQ reconciliation | At-least-once, external email duplicates possible |
| D08 | Single VPS, no HA | Affordable, single point of failure |
| D09 | Folio provisional branding, restrained UI | User can revise visual tokens |
| D10 | One chore per agent turn, human review gate | Slower but easier to learn/test |
| D11 | Local mail catcher initially; durable auth/invite email dispatch wired M07 | Earlier milestones use local adapter; no production release before M07 |
| D12 | API defaults and field bounds in contracts | Exact DTOs generated per chore; review before implementation |

Append decisions with date, context, alternatives, choice, consequences, approval. Do not overwrite history. External email provider, domain, hosting credentials and budget require owner selection before deployment. No live infrastructure or code has been inspected or validated by this documentation kit.


## D13 · Modular contract-first OpenAPI · 2026-12-02

**Decision for review.** Adopt OpenAPI 3.0.3 for the existing v1 API. The legacy generator emitted 3.0.0. Staying in the 3.0 schema dialect preserves current nullability and schema semantics across Swagger UI, Redocly, openapi-typescript and oasdiff. Revisit 3.1 if the API requires its JSON Schema features and the runtime validator supports them.

The growing decorator-generated document couples design review to Nest builds. An independently edited JSON file would duplicate authorship. Module YAML provides one reviewable source, while committed JSON and generated TypeScript support reproducible builds, diffs against earlier revisions and offline consumers. The cost is generated-file churn and the need for independent runtime tests. Keep the working Nest and frontend paths during migration, verify wire parity, then replace their inputs in one approved application change. The selected tool versions are pinned in the workspace and diff script. Owner approval for application cutover is pending.

## Cross-cutting standards update
Proposed refinements: hybrid metadata-driven MVP foundation; strict validation defaults, E.164 phone storage, OpenAPI generation and CI drift checks, reusable UI and security gates. Rate limits, password bounds and numeric caps are initial defaults for owner review; no change to deferred scope.
