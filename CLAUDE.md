# Folio CRM

Status: Approved 2026-12-05 (D42).

Multi-tenant CRM (provisional name "Folio") for small businesses — agencies, retailers and small B2B
teams — covering leads, contacts/companies, pipelines, deals, activities, tasks, reports and audit.
MVP scope is fixed in [docs/requirements.md](docs/requirements.md) and [docs/product/scope.md](docs/product/scope.md);
"Build later" features are prohibited. The design is specified per module in [docs/modules/](docs/modules/README.md).

Start of session: [docs/governance/session-handoff.md](docs/governance/session-handoff.md). Where documents disagree:
[docs/governance/change-management.md](docs/governance/change-management.md). What blocks what: [docs/governance/readiness-checklist.md](docs/governance/readiness-checklist.md).

@AGENTS.md

AGENTS.md is the binding execution contract (one chore per turn, human review gate, required reading
list). This file adds the command and layout reference; where they differ, AGENTS.md wins.

## Commands
Node 22.15.0, pnpm 12.14.0, Docker (Linux containers). Run from the repo root. On Windows `pnpm.cmd` also works.

- Install: `pnpm install --frozen-lockfile`
- Local services: `docker compose --env-file .env --env-file .env.infra up -d --wait` (add `--profile mail` for Mailpit, `--profile files` for the malware scanner); stop with `... down` (keeps volumes)
- Run: `pnpm build`, then `pnpm --filter @folio/api start` (with `NODE_ENV=development`) and `pnpm --filter @folio/web start`; web dev server: `pnpm --filter @folio/web dev`; worker: `pnpm --filter @folio/worker start`; platform admin: `pnpm --filter @folio/admin start` (port 3003, needs `OPERATOR_DB_PASSWORD`)
- Test (all, needs Docker): `pnpm test` — single file: `node --test apps/api/tests/health.test.mjs`; browser tests need `pnpm --filter @folio/api exec playwright install chromium` once
- Lint: `pnpm lint` (Biome, warnings are errors). Format: [TODO] no formatter configured
- Type check: `pnpm typecheck`
- Architecture boundaries: `pnpm architecture:check`
- Dependency audit: `pnpm audit --audit-level high`
- Migrations: create `pnpm db:generate`, apply `pnpm db:migrate`, seed `pnpm db:seed`. No rollback command: fix applied migrations with a forward migration.
- API contract: `pnpm api:lint`, `pnpm api:bundle`, `pnpm api:generate`, `pnpm api:check`, `pnpm api:diff <base-ref>`. Legacy Nest document (until D13 cutover): `pnpm openapi`

Full pre-review checklist: the "Verify the checkout" section of [README.md](README.md).

## Architecture
- Style: modular monolith, one PostgreSQL database, Redis/BullMQ for jobs (D01, D14). See [docs/architecture.md](docs/architecture.md).
- Apps: `apps/web` (Next.js App Router), `apps/admin` (platform admin, Next.js, shares nothing with `apps/web`), `apps/api` (NestJS, composition root), `apps/worker` (jobs/outbox relay).
- Packages: `config` (env validation), `contracts` (browser-safe Zod wire validation), `database` (Drizzle schema, pool, migrations, seed), `api-client` (generated OpenAPI types/transport), `events` (event contracts, empty until M05).
- Modules, ownership and dependency direction: [docs/architecture/module-registry.md](docs/architecture/module-registry.md). Columns: each specification's section F; table ownership: [docs/database-design.md](docs/database-design.md). Implemented so far: `auth` (identity) and `health`.
- Dependency rule: a context owns its writes, queries and repositories. Other contexts call it only through its `public.ts`, never its tables. Keep ORM rows, transactions and HTTP objects inside adapters. Enforced in part by `pnpm architecture:check`.

## Conventions
- API context layout: `apps/api/src/<context>/` with `module.ts` (Nest wiring), `controller.ts`, and `public.ts` only when another context needs it.
- DB schema: one file per owning context in `packages/database/src/schema/<context>.ts`.
- Web: routes in `apps/web/app/<route>/page.tsx`, feature code in `apps/web/features/<feature>/`; `apps/admin` has the same layout. Follow [docs/ui-ux.md](docs/ui-ux.md) and the design system.
- API contract: author YAML in `docs/openapi/modules/` first and keep operation IDs stable. See [docs/openapi/README.md](docs/openapi/README.md).
- Errors and responses: `{data: ...}` envelope; structured error with code and request ID. See [docs/api-contracts.md](docs/api-contracts.md).
- Validation: [docs/validation-standards.md](docs/validation-standards.md). Shared field shapes in `packages/contracts`; Nest owns runtime validation, authorization and business rules.
- Required fields: each module specification's §G **Input fields** table is the source of what every write operation requires (D62; e.g. [Customers §G](docs/modules/customers/specification.md#input-fields), [Leads §G](docs/modules/leads/specification.md#input-fields)). Keep the YAML `required`, the Zod schemas and the form markers in step with it: a required field shows the red `*`; a group rule ("email or phone") is one fieldset whose legend carries the `*`. Never ship a create form that accepts an empty record; test every required and group rule with a 400 case.
- Authorization: authenticate → active membership → role permission → tenant-scoped resource → ownership policy, enforced server-side. Tenant context is transaction-local and RLS-backed (from M03).
- Comments: explain why, not what; usually one to three lines. TSDoc on exports whose contract the signature does not show (preconditions, errors, side effects, concurrency). Production code may cite the `BR-*` rule a check enforces, never chore, milestone, requirement, criterion, decision or section IDs, doc paths, history ("added in", "fixes") or plans ("arrives with M07"). Tests keep `TC-*`/`AC-*` IDs. Full rules: [engineering standards § Code comments](docs/engineering-standards.md#code-comments).
- Tests: `node:test` `.mjs` files in `apps/api/tests/`, `packages/database/tests/`, `tests/` (workspace and architecture). They run against real disposable PostgreSQL/Redis/Mailpit (Compose) and Chromium.

## Rules for agents
- Never edit generated files by hand: `docs/openapi/generated/openapi.json`, `packages/api-client/src/generated/schema.ts`, `docs/openapi.json`, `packages/contracts/openapi.d.ts`. Regenerate them with the commands above.
- Ask before: new dependencies, schema changes that drop or rename data, auth/tenancy changes, CI/CD or infrastructure changes, commits and pushes.
- Never commit `.env` or `.env.infra`; use only the `*.example` development fixtures.
- Record decisions in [docs/decisions.md](docs/decisions.md) (append only), update status in [docs/progress.md](docs/progress.md), and append detailed evidence to [docs/review-log.md](docs/review-log.md). Mark chores REVIEW, never DONE. Keep [docs/README.md](docs/README.md) "Where we are" current.
- Implementation chores: [docs/implementation-plan.md](docs/implementation-plan.md) (one line per chore, criteria owned by one chore each). Requirement-to-test links: [docs/planning/traceability-matrix.md](docs/planning/traceability-matrix.md).
- Design sessions write no application code, migrations or infrastructure changes; approved documents change only through [change management](docs/governance/change-management.md).

## Open decisions
The full ordered list is in [readiness checklist §4](docs/governance/readiness-checklist.md#4-owner-decisions-in-the-order-they-block). The ones that block the next work:
- [DECISION NEEDED] Hosting provider, domain and budget (D08) and trusted proxies (D23). Blocks staging (M03-C05, D38) and production (M10). Email provider (D11) blocks M07.
- [DECISION NEEDED] Jurisdiction, data retention and the erasure waiting period (W10). Block M11 and real customers.
- [OPEN] Formatter not configured (Biome lint only).
