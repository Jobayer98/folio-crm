# Engineering standards

Status: Approved design, mapped by the [standards index](standards/README.md) (D39); status corrected by D43. The agent execution contract is in [AGENTS.md](../AGENTS.md).

## In plain terms

- **The API contract is a deliverable.** It is written and reviewed before code, and generated artifacts are checked in CI.
- **Modules stay separate.** Each module exposes a small public interface; CI rejects code that reaches into another module's internals or tables.
- **UI is built from shared components**, so screens look and behave consistently.
- **No speculative work.** No future-scope features, unneeded abstractions or unmeasured optimizations.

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
