# Module specifications

Status: Living index (design program Phase 4, started 2026-12-04).
Purpose: where each module's specification lives, the template every specification follows, and the readiness rule that gates implementation (D16).
Depends on: [module registry](../architecture/module-registry.md), [domain model](../architecture/domain-model.md), [workflows](../workflows/README.md), [scope](../product/scope.md), [decisions](../decisions.md).

## In plain terms

Each module gets a specification that says exactly what it must do, what it stores, which operations it offers, who may do what, and how it is tested. A milestone may start only when the specifications it needs are approved and have no open item that affects building them (D16). MVP modules get the full template; later modules get a short charter (D15).

## Index

| Module | Specification | Acceptance criteria | Milestone | Status | Readiness |
|---|---|---|---|---|---|
| MOD-IDN Identity | [specification](identity/specification.md) | Inline (retrospective) | M02 (built) | Approved (D30) | Built; I-1, I-2 decisions due before production |
| MOD-TEN Tenancy | [specification](tenancy/specification.md) | [criteria](tenancy/acceptance-criteria.md) | M03 | Approved (D30) | Ready (section N) |
| MOD-AUD Audit | [specification](audit/specification.md) | [criteria](audit/acceptance-criteria.md) | M03 (list M09) | Approved (D32) | Ready (section N); built from M03-C03 |
| MOD-CUS Customers | [specification](customers/specification.md) | [criteria](customers/acceptance-criteria.md) | M04 (conversion parts M05) | Approved (D33) | Ready (D52) |
| MOD-LEA Leads | [specification](leads/specification.md) | [criteria](leads/acceptance-criteria.md) | M04–M05 | Approved (D33) | Ready (D52) |
| MOD-SAL Sales | [specification](sales/specification.md) | [criteria](sales/acceptance-criteria.md) | M05 | Approved (D34, TA-2 in D35) | Blocked: D05, M04 |
| MOD-ENG Engagement | [specification](engagement/specification.md) | [criteria](engagement/acceptance-criteria.md) | M06–M07 | Approved (D35) | Blocked: D06, D07, M05 |
| MOD-ANL Analytics | [specification](analytics/specification.md) | [criteria](analytics/acceptance-criteria.md) | M08 | Approved (D36) | Blocked: D05, M07 |
| MOD-PLT Platform reliability | [specification](platform/specification.md) | [criteria](platform/acceptance-criteria.md) (M03 scope) | M03, M05–M07, pre-customer | Approved (D32, D35–D37): sections 1–11 | M03 items ready; pre-customer part blocked on W10 and D08 |

Accepted, not built: [Operator console](operator-console/specification.md) (D205), with its [screens](operator-console/screens.md) and [criteria](operator-console/acceptance-criteria.md).

Post-MVP modules: [charters](post-mvp-charters.md) (accepted as charters, D37; not approved for implementation, D15).

## Template (MVP modules)

| Section | Contents | Canonical elsewhere (reference, don't repeat) |
|---|---|---|
| A. Overview | ID, purpose, boundary, release, actors, responsibilities, in and out of scope, dependencies, owned data | [Module registry](../architecture/module-registry.md) |
| B. Functional requirements | `REQ-<CODE>-nnn` with parent `Rnn`, behaviour, rules, validation, failure, priority, release | — |
| C. User stories | `US-<CODE>-nnn`: actor, capability, value, related REQs, permissions, flows | [Workflows](../workflows/README.md) for multi-module flows |
| D. Acceptance criteria | `AC-<CODE>-nnn` in `acceptance-criteria.md`, covering success, invalid input, unauthorized, cross-tenant, duplicate, concurrent, missing, invalid state, integration failure, empty, large data, boundaries, recovery | Workflow criteria `WF-nn.ACn` are cited, not copied |
| E. Business rules | `BR-<CODE>-nnn`: required fields, defaults, uniqueness, ownership, transitions, visibility, deletion, retention, cross-module effects | Global rules in the [domain model](../architecture/domain-model.md#5-invariants) |
| F. Database design | Tables, columns, types, keys, constraints, RLS, indexes, ER diagram, transactions, concurrency, migration and archival strategy | Conventions in [database design](../database-design.md) |
| G. API design | Operations with method, path, operation ID, permission, request, response, errors, pagination, idempotency, rate limits | Conventions in [API contracts](../api-contracts.md). The YAML is written at the start of each implementation chore (see below) |
| H. Cross-module contracts | `public.ts` capabilities offered and used, events, transaction ownership, failure, versioning, prohibited access | [Registry matrix](../architecture/module-registry.md#3-dependency-matrix-mvp), [event catalog](../architecture/event-catalog.md) |
| I. Authorization and security | Permission IDs, role matrix, record and tenant checks, sensitive data, audit, abuse cases, rate limits | [Security](../security.md) |
| J. UI and UX | Pages, navigation, forms, tables, states, responsive and accessibility notes, limits, messages | [UI/UX](../ui-ux.md), [UI design](../ui-design.md), [validation](../validation-standards.md) |
| K. Non-functional | Measurable targets, labelled proposed until measured | [Requirements](../requirements.md#non-functional-targets) |
| L. Testing | `TC-<CODE>-nnn` mapped to `AC-*` | [Testing](../testing.md) |
| M. Implementation plan | Chores, order, migrations, risks, rollback | [Roadmap](../implementation-plan.md), [progress](../progress.md) |
| N. Readiness | Checklist; any unresolved implementation-critical item keeps the module **Blocked** | — |

**OpenAPI timing.** The YAML for a module's operations is written and linted at the start of the implementation chore that builds them, as [AGENTS.md](../../AGENTS.md) requires. Section G fixes the operation IDs, paths, permissions, schemas and errors so that YAML is a transcription, not a design step. Adding unimplemented operations to the bundle now would fail the CI operation-inventory check. This replaces the Phase 4 note "module YAML in `openapi/modules/`" in the [design program](../planning/design-program.md).

**Items settled by a specification.** Where a specification settles an item that the workflows left open, the item is marked *settled by this specification* with the decision that approved it (for example D30).

Cross-cutting: the [threat model](../architecture/threat-model.md) (accepted, D32) covers M03; its M04 and M05 sections are accepted (D34); its M06–M07 section is accepted (D35); its M08 section is accepted (D36); its erasure section is accepted (D37); each later milestone adds its section before it starts.

## Readiness rule

A specification is **Ready** only when every item in its section N is checked: the decisions it depends on are accepted, its open items are answered, its dependencies' specifications are approved, and the threat model covers it. Otherwise it is **Blocked**, with each blocker named.
