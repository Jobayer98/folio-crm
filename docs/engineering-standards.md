# Engineering standards
## API documentation as a deliverable

Maintain the wire contract in `docs/openapi/openapi.yaml` and its referenced modules. Pin Redocly CLI and openapi-typescript in the workspace lockfile. Use the pinned oasdiff image for local and CI comparisons. Commit the bundled JSON and generated TypeScript with their YAML source. Review the source change, then reproduce both artifacts in CI. Never maintain an independent Swagger specification.

Each API change follows the ordered checklist in [the contract guide](openapi/README.md). Keep runtime DTO validation, authorization and transaction rules in the server. Test a representative success and each applicable failure against the bundle. The application migration adds openapi-fetch and an OpenAPI 3.0 request/response validator for integration tests. Pin each at adoption after checking compatibility with the repository's Node, TypeScript and module targets.

## Reusable UI and frontend quality
- Use shadcn primitives and design tokens. Organize components/ui (primitives), components/shared (FormField, EmailInput, PhoneInput, MoneyInput, DataTable, Pagination, FilterBuilder, EmptyState, ErrorState, ConfirmDialog, StatusBadge), features/<module> (domain composition). Extract after genuine reuse; no universal mega-component. Typed props, accessible labels/focus/error associations, consistent loading and disabled states.
- Tables use min-width:0 in flex/grid, constrained cells, ellipsis for single line and line-clamp for summaries; full value accessible via detail view or keyboard-accessible disclosure, not hover only. Wrap long URLs/unbroken text with overflow-wrap:anywhere in detail views. Never hide important amounts/status/actions. Use local horizontal scroll for tables/board, no page overflow. Test long names, Unicode, 320px viewport and 200% zoom.
- Follow ui-design.md motion and performance targets. Transform/opacity 120–200ms, reduced motion, cleanup effects/listeners/timers/observers, abort obsolete requests, bounded caches, workspace-scoped keys. Profile before memoizing or virtualizing. Test repeated navigation, dialogs and drag operations for retained objects and lag; document actual results.

## Code and review

### Dependency direction

Keep each business context under its own directory. A peer imports only the owner’s `public.ts` for commands, queries, tokens and DTOs. Nest module wiring can import the peer’s `module.ts` to bind those capabilities. Export only the provider tokens callers need. Use TypeScript interfaces and injection at an actual substitution boundary. Keep a single implementation local until a real caller or adapter justifies an interface.

Use explicit package exports for workspace imports, including type-only imports and re-exports. Keep both the context graph and production source dependency graph acyclic. Resolve a cycle by moving orchestration to the use-case owner, depending on a smaller public capability or emitting a committed domain event for a genuinely asynchronous effect.

Shared packages contain browser-safe wire validation and DTOs, versioned event contracts, typed transport or technical configuration and persistence primitives. Eligibility, authorization, state transitions, recipient selection and scheduling decisions belong to an owner. Public interfaces expose intent and results without ORM entities or repositories. Review changes to package exports, public signatures, SQL and tenant context alongside `pnpm architecture:check`.

### Implementation quality
Strict TypeScript, explicit domain errors, thin controllers, services own transactions, repositories scope queries. No arbitrary SQL, duplicated constants, silent catch, unbounded queries or speculative abstraction. Use migrations with constraints and rollback/forward recovery plan. Review N+1, pool usage, race conditions, accessibility and error states. Add tests with real PostgreSQL/Redis where relevant. Each chore report includes API spec diff, validation boundaries, reusable components, security checks and manual test steps. No future-scope implementation without approval.
