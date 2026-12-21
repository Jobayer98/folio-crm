# Agent instructions — CRM MVP
Start every session with [docs/governance/session-handoff.md](docs/governance/session-handoff.md): it says how to find the current state and what to read for the task. For a chore, use its line in docs/implementation-plan.md and read every specification section and criterion it cites; the specification is the source of truth. Requirements and decisions refine the original plan; do not silently resolve contradictions (see [change management](docs/governance/change-management.md#4-when-documents-disagree)).

Read security.md, validation-standards.md, testing.md, engineering-standards.md and metadata-driven-design.md under docs/ as mandatory additional standards, and docs/ui-ux.md for any frontend work. Apply MVP sections only.

## Execution contract

Standing owner instruction (D84): the remaining chores are approved in advance, and the agent commits locally and may add dependencies. Follow [autonomous delivery](docs/governance/autonomous-delivery.md); where it differs from the review, commit and dependency rules below, it wins until the owner withdraws it.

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
- Loading and async state follow [ui-ux.md §10 "Loading state and async UI"](docs/ui-ux.md#loading-state-and-async-ui); do not invent another pattern. The component that owns a request owns its loading state. Use layout-shaped skeletons (`Skeleton`, with `aria-busy` and `LoadingStatus`), never the empty state, before the first answer. Use `Button pending` for actions and `loading.tsx` with `PageSkeleton` for routes. Apply `failureScope()`: a failed background refresh keeps the data and shows `RefreshFailure`. No global loading flag or overlay, no artificial delay, no new data-fetching library.
- Before marking the task ready for review, report what was verified in the browser, any unverified requirements, design deviations and unresolved decisions.

## Module boundaries

Identify the owning bounded context, tables, public calls and event versions before editing. Use the [module registry](docs/architecture/module-registry.md) and the module's specification (sections F and H). Cross-context calls use a narrow in-process public interface. Repositories, providers and table access stay with their owner. Preserve tenant policy and required atomic commits across orchestration. Put asynchronous side effects behind the owner’s transactional outbox and an idempotent consumer when the owning milestone introduces them.

Run `pnpm architecture:check` and report the result for dependency, persistence or module changes. Explain any new cross-context transaction, FK or read projection. Keep domain behavior out of shared packages. Get an architectural decision before introducing a service process, network boundary, broker or new consistency model.

## End-of-chore report

Summary; files changed; migrations; commands/results; manual test steps with expected results; security/performance considerations; blockers; next proposed chore. Stop for approval.

## Design and documentation work

- Design work follows the [design program](docs/planning/design-program.md) working protocol: one phase or one approved correction package per session, no application code, migrations or infrastructure changes.
- Change approved documents only as [change management](docs/governance/change-management.md#3-changing-an-approved-document) describes: edit the owning document, trace the impact through the traceability matrix, propose before applying, record a decision, then re-run the link and traceability checks.
- Never invent business rules, limits or legal requirements; mark them `[OPEN]` in the owning document and list them in the [readiness checklist](docs/governance/readiness-checklist.md).
- End every session as the [session handoff](docs/governance/session-handoff.md#ending-a-session) requires, so the next session can continue without memory of this one.

## Mandatory cross-cutting gate
Follow the API chore checklist in docs/openapi/README.md. Author contracts in docs/openapi/ and regenerate the bundle and client types by command. Preserve stable operation IDs. Never edit generated files by hand. Before REVIEW, record the baseline revision, breaking-change result, runtime request/response and permission tests, Swagger verification and manual steps. Include the reason for any inapplicable check.
