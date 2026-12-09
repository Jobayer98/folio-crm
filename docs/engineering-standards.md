# Engineering standards

Status: Approved design, mapped by the [standards index](standards/README.md) (D39); status corrected by D43. The agent execution contract is in [AGENTS.md](../AGENTS.md).

## In plain terms

- **The API contract is a deliverable.** It is written and reviewed before code, and generated artifacts are checked in CI.
- **Modules stay separate.** Each module exposes a small public interface; CI rejects code that reaches into another module's internals or tables.
- **UI is built from shared components**, so screens look and behave consistently.
- **No speculative work.** No future-scope features, unneeded abstractions or unmeasured optimizations.
- **Comments explain why.** Code that reads clearly needs none; rules, constraints and trade-offs that the code cannot show get a short comment ([Code comments](#code-comments)).

## API documentation
- The wire contract lives in `docs/openapi/openapi.yaml` and its modules. Redocly CLI and openapi-typescript are pinned in the lockfile; the pinned oasdiff image is used for local and CI comparisons. Commit the bundled JSON and generated TypeScript with their YAML source. Review the source change, then reproduce both artifacts in CI. Never maintain a separate Swagger spec.
- Each API change follows the ordered checklist in [openapi/README.md](openapi/README.md). Runtime DTO validation, authorization and transaction rules stay in the server. Test a representative success and each applicable failure against the bundle. The D13 application migration adds openapi-fetch and an OpenAPI 3.0 validator for integration tests; pin each after checking compatibility with the repo's Node, TypeScript and module targets.

## Reusable UI and frontend quality
- Use shadcn primitives and design tokens. Organize as `components/ui` (primitives), `components/shared` (FormField, EmailInput, PhoneInput, MoneyInput, DataTable, Pagination, FilterBuilder, EmptyState, ErrorState, ConfirmDialog, StatusBadge) and `features/<module>` (domain composition). Extract only after genuine reuse; no universal mega-component. Typed props, accessible labels, focus and error associations, and consistent loading and disabled states.
- Tables use `min-width: 0` in flex/grid, constrained cells, ellipsis for single lines and line-clamp for summaries. Full values must be reachable via the detail view or a keyboard-accessible disclosure, not hover only. Wrap long URLs and unbroken text with `overflow-wrap: anywhere` in detail views. Never hide important amounts, statuses or actions. Use local horizontal scroll for tables and the board, never page overflow. Test long names, Unicode, a 320 px viewport and 200% zoom.
- Follow the rules in [UI/UX: Motion and performance](ui-ux.md#motion-and-performance). Test repeated navigation, dialogs and drag operations for retained objects and lag, and document actual results.

## Code and review

### Dependency direction
- Each business context has its own directory. A peer imports only the owner's `public.ts` for commands, queries, tokens and DTOs. Nest wiring may import the peer's `module.ts` to bind them. Export only the provider tokens callers need. Use interfaces and injection only at an actual substitution boundary; keep a single implementation local until a real caller or adapter justifies an interface.
- Use explicit package exports for workspace imports, including type-only imports and re-exports. Keep the context graph and the production source graph acyclic. Break a cycle by moving orchestration to the use-case owner, depending on a smaller capability, or emitting a committed domain event for genuinely asynchronous effects.
- Shared packages hold only browser-safe wire validation and DTOs, versioned event contracts, typed transport, technical configuration and persistence primitives. Eligibility, authorization, state transitions, recipient selection and scheduling belong to an owner. Public interfaces expose intent and results, never ORM entities or repositories. Review package exports, public signatures, SQL and tenant context together with `pnpm architecture:check`.

### Implementation quality
- Strict TypeScript, explicit domain errors, thin controllers. Services own transactions; repositories scope queries.
- No arbitrary SQL, duplicated constants, silent catches, unbounded queries or speculative abstractions.
- Migrations come with constraints and a forward-recovery plan.
- Review for N+1 queries, pool usage, race conditions, accessibility and error states. Test with real PostgreSQL and Redis where relevant.
- Each chore report includes the API spec diff, validation boundaries, reusable components, security checks and manual test steps. No future-scope implementation without approval.

### Code comments
Proposed in D69. Code says what happens; a comment says why, when the reason is not visible in the code.

- **Default to none.** Prefer a clearer name, type or smaller function over a comment that restates the code. Delete commented-out code.
- **Comment the non-obvious:** business rules, security and tenancy constraints, lock order and race handling, edge cases, performance trade-offs, deliberate omissions, and workarounds for a library or platform behaviour. Example: `// Share lock: a concurrent archive waits until this unit commits.`
- **Keep it short.** Usually one to three lines, in full sentences, present tense, wrapped at 120 columns. Use `//` inside bodies and `/** */` on declarations.
- **TSDoc where it adds a contract**: on exported functions, classes and types, `public.ts` exports above all, when the signature does not say it all: preconditions (runs inside the caller's unit of work), errors (404 vs 409), side effects (audit entry, outbox event) and concurrency. No TSDoc that only repeats the name, and no `@param` or `@returns` that only repeats the type.
- **Identifiers.** In production code cite only the business rule a check enforces (`BR-SAL-019`) so the full rule can be found, and only where the rule is not obvious. Do not write chore or milestone IDs (`M05-C05`), requirement, criterion or workflow lists (`REQ-*`, `AC-*`, `WF-*`), decision IDs, review finding IDs, specification section pointers (`Sales §F`) or document paths: git history, the [traceability matrix](planning/traceability-matrix.md) and the specifications hold those links. Tests are the exception: they carry `TC-*` and `AC-*` IDs as [testing](testing.md#traceability) requires and may cite the `BR-*` or decision ID of the behaviour they pin.
- **No history or plans.** No "added in", "since", "fixes", "arrives with M07" or "until the next chore". Planned work belongs in [progress](progress.md) or the [readiness checklist](governance/readiness-checklist.md); a current gap that affects callers is stated in the present tense (`No relay publishes events yet.`).
- **Long explanations go to documents.** An architectural rationale belongs in the owning specification or a decision record; the comment keeps the one-line consequence for the reader of that code.
- **Keep** license headers, generated-file notices, shebangs and tooling directives (`biome-ignore` and `@ts-expect-error`, each with its reason).
- **Keep comments true.** A change that makes a comment wrong updates or deletes it in the same change; review checks this like code.
