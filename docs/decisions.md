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


## Cross-cutting standards update
Proposed refinements: hybrid metadata-driven MVP foundation; strict validation defaults, E.164 phone storage, OpenAPI generation and CI drift checks, reusable UI and security gates. Rate limits, password bounds and numeric caps are initial defaults for owner review; no change to deferred scope.
