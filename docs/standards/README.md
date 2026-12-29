# Standards index

Status: Approved 2026-12-04 (D39).
Purpose: one place that says, for every engineering topic, which document is authoritative, so standards are never repeated in specifications or contradicted between documents.
Depends on: [engineering standards](../engineering-standards.md), [security](../security.md), [validation](../validation-standards.md), [testing](../testing.md), [API contracts](../api-contracts.md), [database design](../database-design.md), [UI/UX](../ui-ux.md), [UI design](../ui-design.md), [architecture](../architecture.md), [Platform specification](../modules/platform/specification.md), D17.
Authoritative for: the topic-to-document map and the Phase 5 gap list. Not for the standards themselves.

## In plain terms

Folio's rules for writing code, storing data, designing APIs, handling security, testing and building screens already exist, spread across a dozen documents. This page is the map. It also lists what was missing (now written: [observability](observability.md) and [deployment and operations](../architecture/deployment.md)) and three conflicts between documents that need your decision.

## Topic map

| Topic (design brief §12) | Authoritative document | State |
|---|---|---|
| Naming conventions | [Engineering standards](../engineering-standards.md); identifiers in the [design program](../planning/design-program.md#identifier-scheme-d18) | Covered. API field casing in [API contracts](../api-contracts.md#conventions) |
| Project and module structure | [Architecture](../architecture.md#rules-for-engineers), [module registry](../architecture/module-registry.md), `CLAUDE.md` | Covered |
| Coding conventions | [Engineering standards](../engineering-standards.md#code-and-review) | Covered |
| Database conventions | [Database design](../database-design.md#rules-for-engineers) | Covered |
| API conventions, errors, pagination, filtering, sorting | [API contracts](../api-contracts.md#conventions), [OpenAPI guide](../openapi/README.md), [Analytics](../modules/analytics/specification.md#e-business-rules) for filters | Covered |
| Validation | [Validation standards](../validation-standards.md) | Covered; phone library approved (D33) |
| Logging, metrics, tracing, alerting | [Observability](observability.md) | **New** (this phase) |
| Dates and time zones | [Validation standards](../validation-standards.md#field-rules), [report definitions](../requirements.md#report-definitions) | Covered |
| Currency and money | [Validation standards](../validation-standards.md#field-rules), D03, W2 | Covered |
| Search | [Analytics](../modules/analytics/specification.md) | Covered |
| File uploads | Not in the MVP. [MOD-FIL charter](../modules/post-mvp-charters.md#mod-fil-files) | Deferred, by scope |
| Soft deletion and archival | [Domain model §8](../architecture/domain-model.md#8-deletion-archival-and-retention) | Covered |
| Audit logging | [Audit specification](../modules/audit/specification.md) | Covered |
| Background jobs | [Platform §7–9](../modules/platform/specification.md), [event catalog](../architecture/event-catalog.md) | Covered |
| Caching | [Architecture](../architecture.md#operations) and AGENTS.md: no caching until measured; Redis never holds the only copy of data | Covered (rule: none) |
| Configuration | `packages/config` environment validation; [deployment](../architecture/deployment.md#3-configuration-and-secrets) | Covered |
| Feature flags | A flag is created in the platform admin (D224) and asked for by its key with `FeatureAccess` or `@PartOf`. Its chore says when it is removed from the code | **Rule added here** |
| Secrets management | [Security](../security.md#data-and-operations), [deployment](../architecture/deployment.md#3-configuration-and-secrets) | Covered |
| Testing | [Testing](../testing.md), module sections L | Covered |
| Documentation | AGENTS.md, CLAUDE.md, [design program working protocol](../planning/design-program.md#working-protocol); governance documents come in Phase 8 | Partly; Phase 8 |
| Dependency management | AGENTS.md, [security](../security.md#data-and-operations) (audit, review, pinning) | Covered |
| Frontend | [UI/UX](../ui-ux.md) (single frontend standard, D38); [UI design](../ui-design.md) is the owner summary and screen map | Resolved (D38) |
| Deployment, backups, incidents | [Deployment and operations](../architecture/deployment.md) | **New** (this phase) |

## Conflicts that needed a decision

All three were decided on 2026-12-04 as recommended (D38) and applied.

| # | Conflict | Recommendation |
|---|---|---|
| S-1 | **Component foundation.** [Architecture](../architecture.md#technology), [engineering standards](../engineering-standards.md#reusable-ui-and-frontend-quality) and [UI design](../ui-ux.md#folio-visual-decisions) name Tailwind, shadcn/ui and Lucide; none is installed. The built screens use a hand-written token stylesheet (`design-system.css`) and native elements | Decide before M03's first workspace screens. **Recommended:** adopt shadcn/ui (Radix primitives) and Lucide, with Tailwind configured to read the existing tokens, because dialogs, comboboxes, menus and the board need tested accessible primitives that would otherwise be hand-built. This adds production dependencies (approval required). Alternative: keep the token stylesheet and native elements, and correct the documents; cheaper now, costlier for accessible widgets later |
| S-2 | **Minimum test width.** [UI/UX §11](../ui-ux.md#11-responsive-design-and-accessibility) tests 375, 768, 1024 and 1440 px; [UI design](../ui-ux.md#performance-and-memory-acceptance) and [engineering standards](../engineering-standards.md#reusable-ui-and-frontend-quality) require 320 px | Support from 320 px and test 320, 375, 768, 1024 and 1440 px |
| S-3 | **Overlap and Post-MVP wording in the UI documents (F08).** Both documents state visual and interaction rules; UI/UX §8–9 mention custom fields, bulk operations and integration settings, which are not in the MVP | Keep [UI/UX](../ui-ux.md) as the single frontend standard. Move UI design's engineering rules (API integration, motion and performance, acceptance) into it. Reduce UI design to the owner summary and the screen map. Mark the Post-MVP mentions "when that capability ships". The merge changes only wording and location, not rules |

Separately, finding F08's status duplication (README, progress, roadmap status column) is resolved in Phase 7, when the roadmap is revised.
