# Current-state assessment (design program Phase 0)

> **Archived 2026-12-21 (D149).** Kept as a record. Do not plan or build from it: the [implementation plan](../implementation-plan.md) and the module specifications are current.

Status: Approved 2026-12-04. Assessed against commit `e34a46c` on `dev` plus the then-uncommitted working tree.
Purpose: a factual baseline for the design program in [design-program.md](../planning/design-program.md). It records what exists, what the docs claim and where they disagree.
Authoritative for: the Phase 0 findings only. This is a snapshot of 2026-12-04; the later status of each finding is in the [design validation report](design-validation-report.md). Product scope, decisions and status stay in [requirements](../requirements.md), [decisions](../decisions.md) and [progress](../progress.md).

## In plain terms

- **The foundation is solid and small.** About 2,200 lines of production code implement sign-up, sign-in, sessions and password reset, with 14 passing tests against real PostgreSQL, Redis, Mailpit and Chromium. Lint, type checks, the architecture boundary check and the API contract check all pass.
- **No CRM feature exists yet.** There are no workspaces, records, roles or reports. Tenant isolation, the highest-risk part of the product, starts in M03.
- **The documentation is ahead of the code and mostly consistent with it.** The main gaps are depth (no glossary, domain model, workflows, user stories or module specifications) and process (no decision is formally accepted, and the canonical docs are uncommitted).
- **The new design brief widens the product far beyond the documented MVP.** That is compatible with the existing plan only if the owner treats it as the "separate design discussion" the plan calls for. Three decisions must be made before Phase 1 (see [Gate questions](#gate-questions-for-the-owner)).

## 1. Evidence collected

| Check | Command | Result |
|---|---|---|
| Lint | `pnpm lint` | Exit 0. 104 files, no findings |
| Architecture boundaries | `pnpm architecture:check` | Exit 0. 2 of 2 tests passed |
| Type check | `pnpm typecheck` | Exit 0. 9 of 9 tasks |
| API contract | `pnpm api:check` | Exit 0. Bundle reproduced; inventory, schemas and security match the migration baseline |
| Full test suite | `pnpm test` (Docker 29.10.1) | Exit 0. 3 of 3 database tests and 11 of 11 API, browser and workspace tests passed; none skipped |
| Not run | `pnpm build`, `pnpm audit`, `pnpm api:diff`, hosted CI | Build is implied by typecheck and tests but was not run separately. The audit was last recorded as 5 moderate, 0 high. Hosted CI has not seen the uncommitted docs |

Sources read: every file under `docs/` (including the working-tree diff summary), `AGENTS.md`, `CLAUDE.md`, `README.md`, all production source under `apps/` and `packages/`, both migrations, `infrastructure/postgres/init.sql`, `docker-compose.yml` and `.github/workflows/ci.yml`. Test files were inventoried, not reviewed line by line.

## 2. Technology and structure (as built)

| Area | Installed and in use | Documented but not yet installed |
|---|---|---|
| Runtime | Node 22.15.0, pnpm 12.14.0, Turborepo 2.11, TypeScript 5.9 strict | — |
| API | NestJS 12.6 on Express 5, Drizzle ORM 0.45, `pg`, ioredis, Argon2id (`@node-rs/argon2`) | BullMQ, Pino, OpenTelemetry |
| Web | Next.js 16.4 App Router, React 19.3, TanStack Query 5, React Hook Form 7, hand-written `design-system.css` | Tailwind, shadcn/ui, Lucide, openapi-fetch |
| Contracts | Zod in `packages/contracts`; OpenAPI 3.0.3 YAML bundled by Redocly; openapi-typescript | OpenAPI runtime validator for integration tests (D13 cutover) |
| Data | PostgreSQL 16 with separate `folio_migrator` and `folio_app` roles; Redis 7 with AOF and `noeviction` | RLS, tenant context (M03) |
| Tests | `node:test`, Testcontainers, Playwright (Chromium) | Vitest, Supertest, k6 |
| CI | GitHub Actions: gitleaks, audit, lint, architecture, typecheck, build, tests, contract reproduction and diff, fresh-clone bootstrap | Container scanning, deployment |

[architecture.md](../architecture.md#technology) lists the planned stack without marking which parts are installed. Finding F09.

| Workspace | State |
|---|---|
| `apps/api` | Composition root with `health` and `auth` contexts. 11 HTTP operations |
| `apps/web` | 6 auth pages, shared `FormField`, auth feature hooks, a dev proxy for `/api/v1/auth/*` |
| `apps/worker` | Boots an empty Nest context and exits. Expected until M07 |
| `packages/config` | Environment validation for DB, Redis and ports |
| `packages/contracts` | Zod auth input schemas plus the **legacy** generated `openapi.d.ts` that the web app uses today |
| `packages/database` | Pool factory, migrator, seed, auth schema, 2 migrations |
| `packages/api-client` | Generated types from the YAML contract only. No `package.json`, so not yet a workspace package; nothing imports it |
| `packages/events` | `package.json` only. Empty until M05 |

## 3. Feature status against requirements

| Req | Capability | State | Evidence |
|---|---|---|---|
| R01 | Register, verify, login, refresh, logout, reset | **Built**, M02-C04 in review | `apps/api/src/auth/*`, 9 operations, browser tests |
| R15 | CI | **Built** | `.github/workflows/ci.yml`, hosted run recorded for `60bdac2` |
| R15 | HTTPS deployment, monitoring, backup, restore | Not started | No hosting chosen (D08) |
| R02–R14 | Tenancy, roles, CRM records, pipelines, engagement, jobs, search, reports, audit | Not started | No tables, routes or UI |
| — | Production email | Deliberately disabled | `register` and `forgot` return 503 when `NODE_ENV=production` until M07 (D11) |
| — | D13 contract-first cutover | **Partial** | YAML bundle is canonical and checked, but Nest still serves the decorator-generated document and the web app still consumes the legacy types |

## 4. Findings

Severity reflects impact on the design program and on M03, not on today's local-only system.

### Governance and scope

| ID | Severity | Finding | Recommended action |
|---|---|---|---|
| F01 | High | 16 canonical documents are modified and `CLAUDE.md`, `docs/README.md` and `docs/review-log.md` are untracked. The sampled diff (requirements) is a plain-language rewrite with the same rules; the other 15 were not diffed line by line. Hosted CI and history do not contain the docs the project now follows | Owner reviews and authorizes a docs-only commit before Phase 1, so the design program has a stable baseline |
| F02 | High | The design brief asks to design the full product (omnichannel, lead ingestion, marketing, support, automation). [requirements.md](../requirements.md#out-of-scope-for-the-mvp) says "Deferred features are not designed" and the [roadmap](../implementation-plan.md) says later features need "a separate design discussion" | Treat this program as that discussion, with explicit depth limits for non-MVP modules. Decision D15 |
| F03 | High | The brief says no implementation before specifications are approved. The active plan's next step is M03-C01, and [progress.md](../progress.md) expects to start it after M02-C04 approval | Gate each milestone only on the specifications it needs, rather than pausing everything. Decision D16 |
| F04 | Medium | The brief adds target segments (education consultancies, travel and overseas agencies, service businesses, multi-department organizations). Requirements name agencies, retailers and small B2B teams. Departments have no place in the fixed-roles-and-teams model (D02) | Phase 1 product decision. Recorded as D20 (blocked on owner input) and D21 |
| F05 | Medium | No decision is formally accepted. D01–D12 exist only as one-line register rows, without the alternatives, consequences and affected modules the brief requires | Phase 2 writes full records for D01–D12. Owner acceptance remains a gate |
| F06 | Medium | Identifier schemes differ: the repo uses `R01`, `M01`, `M01-C01`, `D01`; the brief asks for `REQ-*`, `MS-*`, `ADR-*` and more | Keep existing IDs and add prefixes only for new artifact types. Decision D18 |
| F07 | Medium | The brief's documentation tree differs from the repo's flat `docs/` layout, which was just rewritten | Reconcile incrementally (see the [reconciliation plan](../planning/design-program.md#documentation-reconciliation-plan)). Decision D17 |
| F08 | Low | Status is repeated in three places: [README](../README.md) "Where we are", [progress](../progress.md) and the roadmap's Status column and checkboxes. [ui-design.md](../ui-design.md) and [ui-ux.md](../ui-ux.md) overlap on visual and interaction rules | Make progress.md the only status source and merge the UI documents in Phase 5 |
| F09 | Low | [architecture.md](../architecture.md#technology) lists Tailwind, shadcn/ui, BullMQ, Pino, OpenTelemetry, Vitest, Supertest and k6 as the stack without marking them as planned. None is installed | Mark planned versus installed in Phase 5 |

### Requirements depth (blocks implementation-ready specifications)

| ID | Severity | Finding |
|---|---|---|
| F10 | High | [security.md](../security.md) marks a threat model as `[TODO]` "to be written before M03". It does not exist, and M03 is next |
| F11 | High | Business rules needed by MVP modules are undefined: lead `source` values; company `industry` values; deal-contact `relationship_role` values; whether a disqualification reason is free text or a list; lead-to-contact field mapping on conversion; allowed workspace currencies; per-entity archive and unarchive permissions; inviting an address that already has an account; workspace creation limits per user; lead duplicate detection (R04 covers contacts only) |
| F12 | High | Three workflows in the brief have no requirement at all: staff departure with record and task reassignment, workspace suspension, and workspace deletion. All three depend on the `[OPEN]` data retention and jurisdiction decision |
| F13 | Medium | No glossary. "Owner" means both the Owner role and a record's owner (`owner_membership_id`). "Assign" (lead assignment) and "owner" are used interchangeably |
| F14 | Medium | Product vision, problem statement, personas and success measures are `[OPEN]` in requirements |
| F15 | Medium | No module has user stories or Given/When/Then acceptance criteria. Acceptance is one sentence per requirement, so tests cannot be traced to criteria |
| F16 | Medium | No event catalog. D14 defers the first event to M05, which is fine for implementation but leaves cross-module effects (deal won → onboarding task, conversion → timeline) without a written contract |

### Implementation and technical debt

| ID | Severity | Finding | When it matters |
|---|---|---|---|
| F17 | High | Each provider creates its own PostgreSQL pool: `Registration`, `Sessions` and the health module each call `createDatabase` (default 5 connections each). Two separate Redis clients exist (`AuthRequests`, health). M03 needs one pool and one transaction runner per process, so transaction-local tenant context and cross-context units of work share a connection. Copying the current pattern per context would multiply connections | Before M03-C02 |
| F18 | Medium | Rate-limit keys use `req.socket.remoteAddress`. Behind the planned Caddy proxy every client shares one address, so a per-IP limit would throttle everyone together. Trusted-proxy handling is required by security.md but not implemented | Before any deployment (staging or M10) |
| F19 | Medium | Error responses generate a fresh random `requestId` at error time. No request-ID middleware or log line records it, so support cannot trace it as [api-contracts](../api-contracts.md#conventions) promises | M03, when error paths multiply. Logging lands in M09 |
| F20 | Medium | Two OpenAPI sources coexist during D13: `docs/openapi.json` with `packages/contracts/openapi.d.ts` (legacy, consumed by web) and the YAML bundle with `packages/api-client` (canonical, unused). CI regenerates both | Cut over before M03 adds workspace routes, otherwise every new route is described twice |
| F21 | Low | `apps/web/proxy.ts` lists each API path in its matcher, so every new route needs a proxy edit. Production routing is planned through Caddy, so local and production routing differ | Decide at the D13 cutover |
| F22 | Low | Auth-internal coupling already recorded under D14: registration imports an HTTP DTO, builds HTTP errors and calls the local mail adapter directly | M07, per D14 |
| F23 | Low | `packages/api-client` and `packages/events` are not real packages yet (missing or empty manifest) | When first consumed |
| F24 | Low | Most API tests run from one entry file (`registration.test.mjs`) that imports helper modules, so a single failure hides the rest of that file's coverage | Before M03 adds tenant suites |

No foreign business-table access, secret in source, or loosened test was found. Observed strengths worth keeping: strict schema checks in migrations (digest formats, canonical email, Argon2id encoding), fail-closed rate limiting, refresh-family replay revocation, and tests against real dependencies.

## 5. Decision status in brief vocabulary

The brief uses Confirmed, Proposed, Approved, Superseded and Blocked. The mapping is recorded as D19.

| Status | Decisions |
|---|---|
| Confirmed (owner-stated fact) | MVP "Build now / Build later" lists, re-stated by the owner in the design brief on 2026-12-04 and identical to the [roadmap scope table](../implementation-plan.md#scope) |
| Approved (Accepted) | None |
| In review | D13, D14, and D15–D19 and D21–D23 from this assessment |
| Proposed (followed, not accepted) | D01–D12 |
| Proposed, confirmation due before its milestone | D05 (before M08), D06 (before M07) |
| Blocked | D08 and D11 (provider, domain, budget), D20 (target segments), data retention and jurisdiction (no ID yet) |
| Superseded | None |

## Gate questions for the owner

These change what Phase 1 produces. Recommended answers are in [decisions](../decisions.md#d15--design-program-scope-and-depth--2026-12-04).

Answered 2026-12-04: questions 1–3 accepted as recommended; question 4 yes (committed as `d9d1268`); question 5 still open.

1. **D15:** design future modules to boundary depth only (recommended), or to full specification depth?
2. **D16:** start M03 once its own specifications are approved (recommended), or pause all implementation until the whole design is approved?
3. **D17:** reconcile the documentation incrementally (recommended), or restructure it into the brief's tree now?
4. **F01:** may the current documentation changes be committed as the design baseline?
5. **D20:** which customer segments must the MVP serve well? Phase 1 can begin without this answer, but the vision and personas cannot be finalized.
