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

## D14 · Bounded contexts inside one modular monolith · 2026-12-02

**Status:** implementation and standards in review. Keep local calls, one PostgreSQL migration journal and the existing process layout. Group functionality by business invariants according to the context map. Contexts expose narrow public contracts. Asynchronous effects use versioned events and the transactional outbox at the scheduled milestone. The Strangler Fig migration path keeps the public contract stable and changes the adapter or routing only when extraction is justified.

**Trade-offs.** A single database preserves atomic conversion, composite foreign keys and tenant-scoped transactions. One runtime DB role cannot enforce all code ownership boundaries. Scoped schema imports and CI prevent common mistakes. SQL and permission review plus real database tests remain necessary. Process-per-context deployment would increase operational and consistency costs now. A generic service/repository framework would hide ownership and add little value for the current five endpoints.

**Inspection and incremental remediation**

| Finding in the current checkout | Action and review point |
|---|---|
| The API composition root imported four auth implementation classes and wired health providers directly. | Fixed in this change. Each context registers private providers in its Nest module. The root imports the modules. |
| Registration consumed the aggregate database schema export. All four existing tables belong to auth. | Moved the declarations to the auth-owned schema and switched registration to its scoped export. Drizzle still generates one journal. Keep the old package export compatible with the four auth tables only. The boundary test rejects new production use of that path. |
| Registration imports an HTTP DTO, constructs HTTP-specific errors and depends directly on the local mail adapter. | These are internal coupling points inside auth. When migrating the auth DTO under D13, use an auth command type and map domain failures at the controller. At the approved M07 delivery change, bind the local and durable delivery mechanisms behind an auth-owned capability. Preserve retry behavior and the post-commit delivery boundary. |
| Health and auth can obtain a general database handle. Raw SQL can bypass schema-import rules. | Health currently only pings. Review all SQL in consuming contexts. At M03 verify restricted DB roles, tenant context and pool reuse. At M08 require owner-scoped reads and inspect any shared read projection and its plan. |
| `packages/contracts/src/auth.ts` contains shared wire validation. The event workspace has no implemented event contract. | Keep field-shape validation shared. Keep password hashing, verification transitions and permission decisions in identity. At M05 define the producer's first real event and atomic outbox write. At M07 test old-version replay and duplicate handling with the real consumer. |

No foreign business-table query was found in current production code. The static gate cannot establish authorization correctness, event compatibility, SQL ownership or atomicity on its own. Human approval is pending before further remediation.

## Cross-cutting standards update
Proposed refinements: hybrid metadata-driven MVP foundation; strict validation defaults, E.164 phone storage, OpenAPI generation and CI drift checks, reusable UI and security gates. Rate limits, password bounds and numeric caps are initial defaults for owner review; no change to deferred scope.
