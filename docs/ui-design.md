# UI design

Status: Proposed. Authentication screens are built (M02). The detailed design system and workflow are in [ui-ux.md](ui-ux.md).

## In plain terms

Folio should look like a calm, professional B2B tool: an original design, not a copy of another product. It uses light neutral surfaces with an indigo accent, and green, amber and red for status, always paired with text or an icon. There are no decorative gradients or gimmicky animation. It works on phones (from 320 px wide) and desktops, is fully usable by keyboard, and targets WCAG 2.2 AA accessibility. Hiding a button is only a convenience: the server always decides what a user may do.

## Screens

| Screen | What the user sees | Milestone |
|---|---|---|
| Sign-in, registration, verification, password recovery | Split brand panel and form on desktop, compact header on mobile, clear errors and states | M02 ✅ |
| Workspace onboarding and switcher | Membership list, create workspace | M03 |
| Settings | Team, invitations, pipeline stages, audit log | M03, M05, M09 |
| Leads, contacts, companies | Search and filter toolbar, paginated table, detail view, create/edit, owner badge | M04 |
| Lead conversion | Explicit create-or-reuse choices, optional deal, confirmation | M05 |
| Deals | Pipeline selector, stage totals, keyboard-accessible Kanban plus list view; cards show title, amount, owner and due date; lost-reason dialog; conflict refresh | M05 |
| Record detail | Summary, activity timeline, tasks, related records | M06 |
| My Tasks | Overdue, today and upcoming; complete or cancel | M06 |
| Dashboard | KPI cards with definitions, date filter, charts, empty states | M08 |
| Reports | Scoped filters; charts with table alternatives | M08 |

## Visual rules

- Light theme by default. A dark theme is optional, via CSS variables, and only if fully tested.
- Neutral slate surfaces, indigo accent, semantic colors with text or icon. Inter or system font, 14 px base, 4/8 px spacing, 8 px radius, subtle borders. No excessive cards.
- shadcn primitives, Lucide icons, accessible labels, consistent tokens.
- Layout: desktop sidebar 240 px (collapsible to 64 px), header 56 px; mobile drawer; never horizontal page overflow. Forms max 720 px wide; tables and board use the available width.

## Interaction rules

- Loading skeletons that match the layout. Empty states with a useful action. Errors with retry. Inline field errors.
- Disable submit while pending. Show a success toast only after the server confirms. Keep form input on failure.
- Confirm destructive actions and restore focus after dialogs.
- Optimistic Kanban moves only with rollback and conflict handling. Conversion is never optimistic, because it cannot be undone.
- Shareable filters live in the URL. Pagination is server-side.

## Rules for engineers

### API integration
Feature hooks use TanStack Query with the centralized openapi-fetch client and types from the generated client schema. The transport owns same-origin cookies, CSRF acquisition, standardized errors and AbortSignal forwarding. Query keys include identity and workspace where applicable. On identity or workspace change, cancel requests and clear scoped data; guard against stale responses. Keep server-only imports out of browser bundles. Document a concrete reason before bypassing the transport. The existing auth hook is the first consumer to migrate under D13.

### Motion and performance
- CSS transform/opacity transitions of 120–200 ms with ease-out. No layout animation on large lists and no perpetual animation. Honor `prefers-reduced-motion`. Use CSS before animation libraries.
- Lazy-load heavy charts and the board. Use server components where appropriate, small client boundaries and stable keys. Virtualize only when measured. Debounce search around 300 ms and abort obsolete requests.
- Avoid unnecessary global state, effects and polling. On unmount, clean up subscriptions, timers, observers, listeners, object URLs and drag handlers. Never store unbounded lists or duplicate query data in state. Profile before memoizing.

### Acceptance
- Keyboard navigation, visible focus, semantic headings, labels, WCAG AA contrast, screen-reader status announcements. Check at 320 px mobile and 1440 px desktop.
- Test loading, empty, error, success and permission states.
- Targets on a documented representative environment (not guarantees): p75 LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1.
- Profile repeated workspace switches, 20 dialog open/close cycles and 50 board moves. After GC, compare retained objects and heap trends, listener counts and requests. Investigate sustained growth or long tasks and record the evidence. Never claim zero leaks from a single snapshot.
- No secrets or customer data in browser logs.
- Also follow the component, text-overflow, zoom and input standards in [engineering-standards.md](engineering-standards.md) and [validation-standards.md](validation-standards.md).
