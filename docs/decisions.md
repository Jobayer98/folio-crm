# Decisions

Status: No decision has formal owner acceptance yet. D01–D12 are the proposed baseline the project is built on; D13 and D14 are in review.

## How to read this

Each decision records a choice, the alternative given up, and the consequence. **Proposed** means the project currently follows the decision but the owner has not formally accepted it. **In review** means it is waiting for owner review. **Accepted** is written only after explicit owner approval.

## Decisions needing the owner

| What | Why it matters | Blocks |
|---|---|---|
| Accept, change or reject D01–D12 | The whole build rests on them | Nothing today, but changing them later is costly |
| Review D13 and D14 | Contract-first API and module boundaries are already in use | D13 application cutover |
| Choose hosting provider, domain, transactional email provider and budget (D08, D11) | Needed for any deployment and for real email | M07 email delivery, M10 deployment |
| Earlier staging environment? `[DECISION NEEDED]` | Today the first deployment happens in M10, so infrastructure risk surfaces last | Roadmap change |
| Confirm D05 and D06 business rules | They define report numbers and automation behavior | M07, M08 |
| Confirm initial defaults: rate limits, password length (12–128), money cap and field limits | Proposed refinements in [security](security.md) and [validation](validation-standards.md), together with metadata-driven pipelines, E.164 phone storage, OpenAPI drift checks and reusable UI/security gates | Nothing today; tunable later |
| Data retention and legal jurisdiction `[OPEN]` | Required before onboarding real customers ([security](security.md)) | Real customer onboarding |

## Decision register

| ID | Decision | What it means in practice | Trade-off | Status |
|---|---|---|---|---|
| D01 | Shared-schema modular monolith | One application and one database; workspaces share tables but are isolated by workspace ID and row-level security | Low running cost; isolation must be strict and heavily tested | Proposed |
| D02 | Fixed roles and membership ownership | Owner/Admin/Manager/Rep only; records belong to a member | No custom roles or per-record sharing | Proposed |
| D03 | Unique active contact email; one currency | Two active contacts cannot share an email in a workspace; one currency per workspace | Shared addresses and multi-currency deferred | Proposed |
| D04 | Same-origin cookie sign-in with rotating opaque refresh token | Sessions live in secure cookies, never readable by page scripts | Requires CSRF protection and serialized refresh | Proposed (implemented in M02) |
| D05 | Current-state reports; explicit stage probabilities | Reports reflect deals as they are now; each open stage has a set win probability | Reopening a deal changes past period totals | Proposed — confirm before M08 |
| D06 | Onboarding task created once per deal | Winning a deal creates one onboarding task | Re-winning does not create another | Proposed — confirm before M07 |
| D07 | PostgreSQL outbox plus BullMQ with reconciliation | Background work survives crashes | At-least-once: an external email may occasionally be sent twice | Proposed |
| D08 | Single server (VPS), no high availability | Affordable hosting | A single point of failure; downtime during outages | Proposed — provider not selected |
| D09 | "Folio" provisional brand, restrained UI | Name and look can change | User can revise visual tokens | Proposed |
| D10 | One chore per agent turn, human review gate | Every change is reviewed before the next | Slower, but easier to learn and test | Proposed — in daily use |
| D11 | Local mail catcher until M07, then durable email | Real email only from M07 | No production release before M07 | Proposed (local part implemented) |
| D12 | API defaults and field limits defined in contracts | Exact payloads are fixed per chore | Reviewed before each implementation | Proposed |
| D13 | Modular contract-first OpenAPI | API is designed in YAML first; types generated | Generated-file churn; needs runtime tests | In review |
| D14 | Bounded contexts inside one modular monolith | Strict module ownership enforced by CI | One DB role cannot enforce all ownership; review still needed | In review |

## Adding a decision

Append. Never overwrite history. Record the date, context, alternatives, choice, consequences and approval. Changing a decision means adding a new one that supersedes it.

Pending owner selection before any deployment: external email provider, domain, hosting credentials and budget. These documents do not validate any live infrastructure.

## Decision records

The detailed records for D13 and D14 follow, unchanged. D01–D12 have only the register entries above.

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
