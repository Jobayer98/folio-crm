# Agent instructions — CRM MVP
Read docs/requirements.md, architecture.md, database-design.md, api-contracts.md, ui-design.md, testing.md, decisions.md, progress.md and MVP-IMPLEMENTATION-PLAN.md before editing. Use docs/prompt.md for the current milestone. Requirements and decisions refine the original plan; do not silently resolve contradictions.

Read security.md, validation-standards.md, engineering-standards.md and metadata-driven-design.md under docs/ as mandatory additional standards. Apply MVP sections only.

## Execution contract
- Inspect existing code, git status and current progress first. Preserve unrelated changes. Never reset, delete user work, expose secrets or deploy without approval.
- Work on exactly one numbered chore from the active milestone. Report intended files, acceptance criteria and dependencies before editing. Implement only that chore; stop after verification and request human review. Do not advance automatically.
- For an API slice, update and lint the module YAML first. Implement the migration, constraints, domain rules, authorization and runtime validation against it. Bundle and generate types before integrating the client, then run contract, integration and browser tests. Foundation chores may be infrastructure-only.
- Use strict TypeScript; no unexplained any, ignored errors, placeholder success, fake production data, disabled tests or speculative abstractions. Prefer existing conventions. Pin compatible dependencies and commit lockfile changes; no unnecessary packages.
- Run relevant lint, typecheck, tests and build. Report exact commands, exit status and failures. Never claim tests ran if they did not. Update status in docs/progress.md and append evidence, changed files, manual test instructions and unresolved issues to docs/review-log.md. Mark REVIEW, not DONE, until human approval.
- Do not commit, push, install external services or run destructive migrations without explicit authorization. Local development commands are permitted. Never use production credentials in tests.
- When commits are authorized, group related changes by purpose and omit agent co-author trailers.
- If a genuine ambiguity affects security, data loss, scope or cost, stop and ask one specific question; otherwise use documented defaults and record the decision. Do not invent requirements.

## Security and quality
Every tenant query, mutation, search, report and job must enforce tenant context and appropriate resource policy. Use parameterized SQL, explicit DTOs, composite foreign keys, RLS and transactional audit/outbox. Never trust client roles or ownership. Do not hold DB transactions during network calls. No caching until measured; clear client state on identity/workspace change. Follow UI accessibility, cleanup and performance gates. Build later features are prohibited.

## Frontend Product Quality — Mandatory

Before implementing or modifying any frontend feature, read and strictly follow [docs/ui-ux.md](docs/ui-ux.md). Treat every frontend task as commercial SaaS product engineering.

- Reuse the established design system, components, layouts and semantic design tokens. Avoid inconsistent styling, duplicate components, arbitrary design values and generic placeholder interfaces.
- Maintain consistent visual hierarchy, responsive behavior, accessibility and complete interaction states.
- Verify both functional behavior and visual quality. Whenever browser tooling is available, open the changed UI in an actual browser and visually inspect its layout and applicable interaction states at relevant viewport sizes.
- Preserve existing business logic, security, authorization and tenant isolation throughout UI improvements.
- Before marking the task ready for review, report what was verified in the browser, any unverified requirements, design deviations and unresolved decisions.

## Module boundaries

Identify the owning bounded context, tables, public calls and event versions before editing. Use the context map in `docs/architecture.md`. Cross-context calls use a narrow in-process public interface. Repositories, providers and table access stay with their owner. Preserve tenant policy and required atomic commits across orchestration. Put asynchronous side effects behind the owner’s transactional outbox and an idempotent consumer when the owning milestone introduces them.

Run `pnpm architecture:check` and report the result for dependency, persistence or module changes. Explain any new cross-context transaction, FK or read projection. Keep domain behavior out of shared packages. Get an architectural decision before introducing a service process, network boundary, broker or new consistency model.

## End-of-chore report

Summary; files changed; migrations; commands/results; manual test steps with expected results; security/performance considerations; blockers; next proposed chore. Stop for approval.

## Mandatory cross-cutting gate
Follow the API chore checklist in docs/openapi/README.md. Author contracts in docs/openapi/ and regenerate the bundle and client types by command. Preserve stable operation IDs. Never edit generated files by hand. Before REVIEW, record the baseline revision, breaking-change result, runtime request/response and permission tests, Swagger verification and manual steps. Include the reason for any inapplicable check.
