# UI design

Status: Owner-facing summary. Authentication screens are built (M02). Every design and frontend rule now lives in [ui-ux.md](ui-ux.md), the single frontend standard (D38, merged 2026-12-04).

## In plain terms

Folio should look like a calm, professional B2B tool: an original design, not a copy of another product. It uses a cool gray canvas with near-white panels, one deep blue accent, teal for information and green, amber and red for status, always paired with text or an icon, in IBM Plex Sans (D78). The Folio logo never changes with a redesign. There are no decorative gradients or gimmicky animation. It works on phones (from 320 px wide) and desktops, is fully usable by keyboard, and targets WCAG 2.2 AA accessibility. Hiding a button is only a convenience: the server always decides what a user may do.

## Screens

| Screen | What the user sees | Milestone |
|---|---|---|
| Sign-in, registration, verification, password recovery | Form on the left and a deep blue brand panel on the right on desktop, logo above the form on mobile, clear errors and states | M02 ✅ |
| Workspace onboarding and switcher | Membership list, create workspace | M03 |
| Invitation acceptance | Preview card and Join button; sign-in prompt if needed; a mismatch message shows the invited address only partly | M03 |
| Settings | Team, invitations, pipeline stages, audit log | M03, M05, M09 |
| Leads, contacts, companies | Search and filter toolbar, paginated table, detail view, create/edit, owner badge | M04 |
| Lead conversion | Explicit create-or-reuse choices, optional deal, confirmation | M05 |
| Deals | Pipeline selector, stage totals, keyboard-accessible Kanban plus list view; cards show title, amount, owner and due date; lost-reason dialog; conflict refresh | M05 |
| Record detail | Summary, activity timeline, tasks, related records | M06 |
| My Tasks | Overdue, today and upcoming; complete or cancel | M06 |
| Unassigned onboarding tasks | Owners and Admins see system-created onboarding tasks left unassigned (deal owner inactive) and assign them | M07 |
| Header search and filter builder | Search across visible records from the header; nested filters on lists, kept in the URL | M08 |
| Dashboard | KPI cards with definitions, date filter, charts, empty states | M08 |
| Reports | Scoped filters; charts with table alternatives | M08 |
| Erase workspace and cancel erasure | Owner-only settings page with password and typed name; cancel page until the run starts | M11 |

Screen-level detail for each module is in its specification's section J ([modules](modules/README.md)).

## Where the rules are

| Rules | Now in |
|---|---|
| Visual decisions (theme, colours, type, spacing, layout sizes, components) | [UI/UX: Folio visual decisions](ui-ux.md#folio-visual-decisions) |
| Interaction rules (states, submission, dialogs, optimistic updates, URLs) | [UI/UX: Interaction rules](ui-ux.md#interaction-rules) |
| API integration in the web app | [UI/UX: API integration](ui-ux.md#api-integration) |
| Motion and performance | [UI/UX: Motion and performance](ui-ux.md#motion-and-performance) |
| Accessibility, performance and memory acceptance | [UI/UX: Performance and memory acceptance](ui-ux.md#performance-and-memory-acceptance) |
