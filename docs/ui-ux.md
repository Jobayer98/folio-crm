# Folio CRM — Product Design & Frontend Engineering Standards

Status: Authoritative frontend standard (AGENTS.md). The rules formerly in [ui-design.md](ui-design.md) were merged here on 2026-12-04 without change of meaning (D38, S-3); ui-design.md keeps the plain-language summary and the screen map.

## 1. Role and objective

Act as a Senior Product Designer, UI/UX Architect and Lead Frontend Engineer with experience building commercial SaaS products.

Folio is a real-world, multi-tenant CRM product for small and medium-sized businesses. It must look, feel and behave like a mature commercial SaaS application, not a university project, tutorial, prototype or generic admin template.

Functional correctness alone is not sufficient. Visual quality, usability, consistency, accessibility, responsiveness and maintainability are mandatory acceptance criteria.

## 2. Design direction

Take inspiration from the design quality of:

- Linear — visual hierarchy, typography and simplicity.
- Attio — modern CRM experience and data presentation.
- HubSpot — CRM workflows and usability.
- Notion — clean layouts and intuitive interactions.
- Stripe — consistency, forms and professional visual polish.

Do not directly clone these products. Establish a distinct and consistent visual identity for Folio.

The design must be modern, minimal, professional, refined, information-dense where appropriate and suitable for daily business operations.

Avoid excessive gradients, decorative shadows, oversized headings, unnecessary cards, excessive rounded corners, random colors, excessive whitespace and generic AI-generated layouts.

## 3. Audit before implementation

Before modifying any frontend code:

- Inspect the existing frontend architecture, dependencies, components and styling.
- Review AGENTS.md, architecture.md, requirements.md, security.md and relevant project documentation.
- Identify inconsistent layouts, duplicated components, poor UX and visual weaknesses.
- Preserve existing business logic, authentication, authorization, API contracts and tenant isolation.
- Reuse the existing technology stack unless a change is justified and approved.
- Establish a design direction before redesigning individual pages.

Do not immediately start writing random UI components.

## 4. Establish a centralized design system

Create reusable design tokens for:

- Brand and semantic colors.
- Backgrounds and surfaces.
- Typography and font weights.
- Spacing and sizing.
- Border radius and borders.
- Shadows and elevation.
- Focus states.
- Breakpoints.
- Animation durations.
- Z-index layers.

Use semantic tokens rather than hardcoded colors and arbitrary values.

Recommended initial direction:

- Typography: one professional sans-serif (Folio uses IBM Plex Sans, D78).
- Base spacing: 4px scale.
- Body text: 14–16px.
- Form controls: 36px in dense desktop work views, 44px on phones and on the screens before a workspace.
- Border radius: 6–10px for standard controls.
- Icons: one consistent icon library (Lucide, D38).
- Neutral surfaces with a restrained brand accent.
- Accessible contrast and visible keyboard focus.

Treat these values as a starting point and maintain consistency throughout the application.

### Folio visual decisions

- Light theme by default. A dark theme is optional, via CSS variables, and only if fully tested.
- Cool gray canvas and near-white panels, one deep blue accent for the primary action, selection and focus; green only for success and teal for information, always with text or an icon. IBM Plex Sans, self-hosted at build time, 14 px base with tabular figures in data; 4 px spacing; radius by nesting level (4 px inline marks, 6 px controls, 10 px surfaces); hairline borders; elevation only for what floats. Tables and dividers over cards (D78).
- The Folio logo (navy tile, blue mark, "Folio CRM") never changes with a redesign; it has its own fixed tokens.
- Three page measures: forms and settings 720 px, record pages 1200 px with a 340 px fact rail beside the timeline from 1280 px, lists and the board 1600 px.
- shadcn/ui components on Radix primitives, Lucide icons and Tailwind configured from the semantic tokens in `design-system.css` (D38), with accessible labels and consistent tokens.
- Layout: desktop sidebar 240 px (collapsible to 64 px), header 56 px; mobile drawer; never horizontal page overflow. Forms max 720 px wide; tables and board use the available width.

### Implemented foundations

The web root imports `apps/web/app/design-system.css`. Use its semantic color, type, spacing, focus, layer and motion tokens in feature styles. Apply `primary-action` to native primary buttons so submit, disabled and keyboard behavior remain native. Use the shared `FormField` for labeled text, email and password inputs. It associates field errors with their input and provides an independently operated visibility button for each password field. Callers still own validation and submission. From M03, new shared components are built on shadcn/ui and Radix primitives styled through Tailwind mapped to these tokens (D38); existing auth components move over only when touched. Every form control is a shadcn component from `components/ui`; feature code never writes a bare `input`, `select` or `textarea` (D81, proposed). Drag and drop uses `@dnd-kit/core`, not the browser's drag events, and always has a keyboard equivalent. A drag surface wider than the screen scrolls itself while an item is held near its edge, and a release outside it changes nothing.

M03-C01 added the application shell foundations: `app/tailwind.css` maps the tokens to Tailwind utilities without Tailwind preflight (auth screens keep their rendering) and loads after the design system so utilities win over element selectors; every box uses `border-box`. Primitives live in `components/ui` (button with a `pending` state, input, textarea, select, checkbox, radio group, popover, calendar, badge, skeleton, spinner, dropdown menu, sheet), shared compositions in `components/shared` (FormField with an optional hint, SelectField, ErrorState with request reference and RefreshFailure, LoadingStatus, PageSkeleton, Toast, PageHeader). How they combine for loading is in §10 "Loading state and async UI". Concrete values and layout rules are in [apps/web/DESIGN.md](../apps/web/DESIGN.md) (approved with M03-C01; visual refresh D78, proposed). The approved visual reference is the clickable mockup set in `design/mockups/` (pages, dialogs and states); where it shows a feature that is not built yet (global search, dashboard, My tasks, reports, audit log, erasure), the app leaves it out until its milestone.

Auth forms use a 25rem maximum content width (D78, was 26rem under D67), 44px minimum controls and a visible outline for keyboard focus. Sign in and registration use `AuthCard` (D98): a bordered two-part card with an illustrated panel from 56.25rem and the form card alone, under the logo, below it. Registration asks for the password once, with the visibility button to check it. Every other screen before a workspace (entry, verification, recovery, workspace choice, onboarding, invitations) uses `AuthLayout`: the logo above one centred card (D99). A user's first workspace is followed by optional steps for sales stages, invitations and one lead, then a summary (D99). Shared parts: `FormField` (with `labelAction`), `PasswordInput`, `SubmitButton`, `ErrorState`, and in `features/auth` `AuthStatusView`, `AuthFooter` and `PasswordRequirements`. Reduced-motion settings turn off button transitions. Use a native link for navigation and a native button for submitting a command. Verification offers retry on a temporary failure and sign-in or registration when a link is unusable. After registering, `VerificationPending` shows the recipient, resend with a pause, spam guidance and address correction; signing in goes straight to the invitation, otherwise into a workspace: the one last opened in this browser, or the first one on a new device. Only a user with no workspace sees onboarding, and the workspace list appears only when none can be opened or the list cannot be read (D68, D79, proposed). Session checks never block the sign-in form: it renders at once, a check behind it only navigates or reports a failure beside the form, and it never clears typed input. Signing in and signing out each keep one progress state (the pending button; a "Signing out…" status with the page inert) until the next page replaces the current one. A signed-in page that loads cold shows its own loading layout, not a separate session screen (D68 R-1, proposed).

## 5. Reusable component architecture

Build a reusable component system with clear separation between UI primitives, shared application components, layouts and feature-specific components.

Include reusable components for:

- Buttons and icon buttons.
- Text inputs, password inputs and textareas.
- Select, combobox and multi-select.
- Date, phone, currency and numeric inputs.
- Checkboxes, radio buttons and switches.
- Dialogs, drawers and confirmation dialogs.
- Dropdown menus, tooltips and popovers.
- Tabs, badges and avatars. Tabs stay in one row that scrolls sideways on a narrow screen, with the chosen tab in sight.
- Data tables, pagination and filters.
- Search bars and command menus.
- Toast notifications and inline alerts.
- Skeletons, empty states and error states.
- Page headers, breadcrumbs and section headers.
- Sidebar and workspace switcher.

Every interactive component must support applicable hover, focus, active, disabled, loading, error and selected states.

Do not duplicate components across features. Do not introduce unnecessary abstractions for components that have no meaningful reuse.

## 6. Application shell

Design a consistent authenticated application shell containing:

- Collapsible navigation sidebar.
- Workspace switcher.
- Permission-aware navigation.
- Global search.
- Breadcrumb navigation.
- Contextual page actions.
- Notifications, where supported.
- User profile menu.
- Responsive mobile navigation.

Maintain consistent page padding, alignment, content widths and navigation behavior.

The sidebar must be configuration-driven and permission-aware. UI visibility must never replace backend authorization. Folio groups the navigation under Workspace, Customers, Sales and Administration, remembers the collapsed state on the device and labels collapsed items with tooltips (D72, proposed; values in `apps/web/DESIGN.md`).

## 7. Authentication experience

Design a polished, branded authentication experience covering existing and approved authentication flows:

- Sign in.
- Registration.
- Forgot password.
- Reset password.
- Email verification.
- Invitation acceptance.
- Workspace selection.
- Workspace onboarding.

Use a shared authentication layout.

Provide clear headings, helpful supporting text, properly sized forms, password visibility controls, inline validation, loading states and accessible error messages.

Use a professional branded visual panel on larger screens where appropriate. Simplify the layout on mobile.

Use Folio branding consistently.

Do not add social login, MFA or other authentication features unless supported by the existing backend or explicitly approved.

## 8. CRM-specific user experience

Design CRM pages around actual business workflows rather than simply displaying database entities.

### Dashboard

Prioritize actionable information, meaningful KPIs, upcoming tasks, recent activity and pipeline summaries.

Avoid decorative charts and meaningless statistics.

### Leads and contacts

Provide searchable, filterable and sortable data tables, contextual actions, status indicators, ownership information and, once they ship (CAP-031, CAP-043), bulk operations.

Support long names, emails, phone numbers and, once custom fields ship (CAP-040), custom field values without breaking layouts.

### Sales pipeline

Provide a professional Kanban experience with configurable stages, deal counts, deal values, clear ownership and appropriate drag-and-drop interactions.

Support loading, empty stages, failed updates and permission restrictions.

Do not hardcode pipeline stages or custom fields.

### Record details

Use clear information hierarchy, contextual actions, activity timelines and organized sections or tabs.

Keep the most important information immediately visible.

### Settings

Organize settings into understandable categories, including workspace, members and teams, pipelines and the audit log; custom fields and integrations appear only once those capabilities ship.

Only expose implemented and authorized functionality.

## 9. Forms and data presentation

Forms must have persistent labels, helpful placeholders, meaningful validation messages and clear submission feedback. Every required field shows a red `*` after its label, in every form (D56); forms that also have optional fields state "Fields marked * are required." The marker never replaces the field's `required` state for assistive technology.

Apply consistent validation for:

- Email addresses.
- Phone numbers and country codes.
- Password requirements.
- Required fields.
- Text length limits.
- Numeric ranges and precision.
- Currency and amount limits.
- Negative values according to business rules.
- Date ranges.
- Dynamic custom fields, once they ship (CAP-040).

Frontend validation improves UX but must not replace server-side validation.

Prevent text overflow, broken layouts, accidental duplicate submissions and silent failures.

Warn users about unsaved changes where appropriate.

## 10. Complete UI states

Every applicable page must handle:

- Initial loading.
- Background refresh.
- Empty data.
- No search results.
- Validation errors.
- API failures.
- Network failures.
- Permission denied.
- Session expiration.
- Successful operations.
- Partial or unavailable data.

Use skeletons that match the actual page layout. Provide actionable empty states and retry options where appropriate.

### Loading indicator text standards

- Do not display visible loading text for routine page navigation, initial data fetching, or background session revalidation.
- Use layout-matching skeletons or subtle progress indicators for page and component loading.
- Use contextual progress text for user-initiated actions and prolonged blocking operations.
- Avoid technical messages that expose internal implementation details, such as "Checking session", "Fetching data", or "Validating token".
- Provide screen-reader-accessible loading announcements even when visible loading text is omitted.
- Never hide an existing usable interface solely to display a loading indicator.
- Never render protected content before the required session and workspace context has been resolved.

(Owner standard, 2026-12-09, D68 R-1.)

Do not leave blank screens or expose raw backend errors to users.

### Loading state and async UI

Every asynchronous state has one owner and one place on screen. There is no global loading flag and no full-page overlay for ordinary work (D70, proposed). The text rules above still apply.

**Five categories.**

| Category | Owner | Trigger → done | What the user sees |
|---|---|---|---|
| Application start | `SignedIn` (session gate, `features/tenancy/session.tsx`) | cold load of a signed-in page → identity confirmed | The page's own skeleton (`ShellSkeleton` on `/w`, workspace entry's on `/workspaces`); never a "checking session" screen. Not on route changes or API calls |
| Route navigation | Next.js `loading.tsx` per workspace section | link followed → next page rendered | The shell (sidebar, header, settings tabs) stays mounted; the page area shows that page's route skeleton at once (`ListPageSkeleton`, `RecordPageSkeleton` or `PageSkeleton`) |
| Initial data | The component that calls the query | query has no data → first answer | A skeleton shaped like the content, in that component only; other sections render as soon as their own data arrives |
| Action (mutation) | The control that started it | click or submit → server answer | `Button pending` (or `SubmitButton` on auth pages): disabled at once, spinner, "Verb-ing…" label; the form or dialog stays open with its values |
| Background refresh | The query | refetch with data already shown → answer | Nothing new: the data stays. Filter or page changes keep the previous rows dimmed (`opacity-60`, `aria-busy`) until the new ones arrive |

**Which component.**

| Situation | Use | Never |
|---|---|---|
| Page area between routes | `loading.tsx` → the screen's own placeholder inside `PageSkeleton`, `ListPageSkeleton` or `RecordPageSkeleton` | A blank area or the previous page left looking current |
| A list, table, card or detail with no data yet | The screen's own placeholder, with the same layout and fixed words as the loaded screen (`TableSkeleton` for lists; shared pieces in `components/shared/skeletons.tsx`); container `aria-busy="true"`, first child `LoadingStatus` | A generic block that does not match the screen; a spinner or "Loading…" text; the empty state |
| A button's action in flight | `Button pending pendingLabel="Saving…"`; auth forms `SubmitButton` | Hiding the form; a second request on a second click |
| "Show more" in flight | `Button pending pendingLabel="Loading…"` | Replacing the loaded rows |
| Long blocking work the user started (sign out) | `Spinner` with a status message, page `inert` | A full-screen overlay |
| Measurable long work (imports, exports) | A determinate progress bar, or background-job status for work that outlives the page | An endless spinner. None exists yet; add the component with the first such feature |
| First load failed (nothing to show) | `ErrorState` with the reference and "Try again" | The empty state |
| Refresh failed with data shown (network, 5xx, 429) | Keep the data; `RefreshFailure` above it | Replacing the data with an error |
| Refresh answered 403, 404 or 409 | The view's not-found or error state: the answer is authoritative | Keeping data the server says is gone or no longer readable |

`failureScope(query)` (tenancy's `public.ts`) gives `"load"`, `"refresh"` or `"none"`, so every view applies the last three rows the same way.

**Timing and motion.** Feedback for a user action is immediate: the control disables in the same event. Skeletons show on the first frame with no delay, because a delay would leave the area blank; for the same reason there is no minimum display time. Nothing is ever delayed on purpose: not sign in, navigation or content that is ready. Motion uses the motion scale in `apps/web/DESIGN.md` (D71, proposed): 120 ms for controls, 150 ms for menus and popovers, 200 ms for dialogs, backdrops and toasts, 250 ms for the sidebar and drawer. Skeletons shimmer (D78). The shimmer, the spinner and every transition stop under `prefers-reduced-motion`. Skeletons reserve the space of the content they stand for, so nothing jumps when it arrives (cumulative layout shift under 0.1).

**Session and workspace.** The sign-in form shows at once; sign in and sign out each keep one progress state until the next page replaces the current one; background session checks are silent and never clear typed input (§7, D68 R-1). While a workspace switch is in flight, the old workspace's navigation is inert, so it cannot be clicked or prefetched. Then the page area remounts, and the previous workspace's cached queries are dropped before the new one renders (AC-TEN-010). Cached data is keyed by identity and workspace, and it is cleared when the identity changes in any tab. A loading state never decides access: the server authorizes every request.

**Errors, empty and offline.** The empty state shows only after a successful answer with no rows. Offline, a load inside a page fails at once with "Check your connection" and "Try again" rather than waiting silently; a background refresh offline keeps its data. List filters, pages and view switches change the URL in the browser (D79, proposed), so offline they fail like any load inside a page. A navigation to another page offline fails in the router, and the browser shows its offline page (known limitation W-L2). Error text never shows internal detail; the request reference is shown for support.

**Accessibility.** One announcement per load: `LoadingStatus` inside the region that owns the load. Secondary regions that load with it, such as the shell's navigation and workspace switcher, are only `aria-busy`. Skeletons and spinners are `aria-hidden`. Pending buttons keep an accessible name (the pending label). Background refreshes announce nothing and never move focus. A failed refresh is an alert with a focusable retry.

**Correct and incorrect.**

```tsx
// Correct: data first, then the failure scope, then the skeleton.
const failure = failureScope(lead);
if (failure === "load") return <ErrorState … onRetry={() => void lead.refetch()} />;
if (!lead.data) return <div aria-busy="true"><LoadingStatus label="Loading lead" /><Skeleton … /></div>;
return <>{failure === "refresh" && <RefreshFailure … />}<LeadView lead={lead.data} /></>;

// Incorrect: a failed refetch hides valid data; the region is a live region with no text, so nothing is announced.
if (lead.isError) return <ErrorState … />;
if (lead.isPending) return <div role="status" aria-label="Loading lead"><Skeleton … /></div>;
```

```tsx
// Correct
<Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">Save changes</Button>
// Incorrect: no spinner and its own disabled logic, which drifts from the other buttons
<Button type="submit" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save changes"}</Button>
```

**QA checklist for every async UI change.**

- [ ] With DevTools "Slow 4G": the shell stays still between pages; the page area shows a skeleton at once.
- [ ] A cold load shows a skeleton shaped like the content, never the empty state.
- [ ] Stop the API (or block the request): the first load shows `ErrorState` with a reference and "Try again"; a refresh with data shown keeps the data and shows `RefreshFailure`.
- [ ] Every action button disables at once, shows its "Verb-ing…" label, sends one request on a double click, keeps typed input and recovers on failure.
- [ ] Back and forward show cached pages at once.
- [ ] Offline: a new load says to check the connection.
- [ ] Reduced motion: the spinner is still. 320 px: no sideways scroll.
- [ ] Screen reader: one announcement per load, none for background refreshes.
- [ ] Sign out, then sign in as someone else: nothing from the previous identity or workspace appears.

### Interaction rules

- Loading skeletons that match the layout. Empty states with a useful action. Errors with retry. Inline field errors.
- Disable submit while pending. Show a success toast only after the server confirms. Keep form input on failure.
- Confirm destructive actions and restore focus after dialogs.
- Optimistic Kanban moves only with rollback and conflict handling. Conversion is never optimistic, because it cannot be undone.
- Shareable filters live in the URL. Pagination is server-side.

## 11. Responsive design and accessibility

Support desktop, tablet and mobile layouts.

Support widths from 320px. Test representative viewport widths of 320px, 375px, 768px, 1024px and 1440px (D38, S-2).

Requirements:

- No unintended horizontal page overflow.
- Responsive navigation and forms.
- Appropriate handling of wide data tables.
- Keyboard-accessible interactions.
- Semantic HTML.
- Accessible labels and error associations.
- Visible focus indicators.
- Accessible color contrast.
- Reduced-motion support.
- Appropriate screen-reader announcements.

Target WCAG 2.2 AA accessibility.

## 12. Frontend engineering standards

- Maintain feature-based modular architecture.
- Separate presentation, application logic and API communication.
- Keep UI components loosely coupled from backend implementation details.
- Use typed API contracts aligned with modular OpenAPI YAML documentation.
- Centralize API error handling and formatting utilities.
- Avoid duplicated business logic.
- Avoid unnecessary dependencies and premature abstractions.
- Prevent unnecessary re-renders and network requests.
- Use pagination or virtualization for large datasets where appropriate.
- Preserve existing security boundaries and tenant isolation.
- Never expose secrets, tokens or sensitive information in logs or UI errors.

Do not use fake data, placeholder buttons or simulated functionality in production flows.

### API integration

Feature hooks use TanStack Query with the centralized openapi-fetch client and types from the generated client schema. The transport owns same-origin cookies, CSRF acquisition, standardized errors and AbortSignal forwarding. Query keys include identity and workspace where applicable. On identity or workspace change, cancel requests and clear scoped data; guard against stale responses. Keep server-only imports out of browser bundles. Document a concrete reason before bypassing the transport. The existing auth hook is the first consumer to migrate under D13.

### Motion and performance

- CSS opacity, scale and translate motion of 120–250 ms from the motion tokens (D71, proposed); never `transition-all`. No layout animation on large lists, no page transitions and no perpetual animation. Honor `prefers-reduced-motion`. Use CSS before animation libraries.
- Overlays (dialogs, the drawer, menus, popovers, toasts) get their entry and exit motion from the shared primitives' `motion-*` classes, never from feature code. Exits are CSS keyframes on `data-state="closed"`, so Radix keeps the element mounted until the exit ends; a closing overlay takes no pointer events.
- Lazy-load heavy charts and the board. Use server components where appropriate, small client boundaries and stable keys. Virtualize only when measured. Debounce search around 300 ms and abort obsolete requests.
- Avoid unnecessary global state, effects and polling. On unmount, clean up subscriptions, timers, observers, listeners, object URLs and drag handlers. Never store unbounded lists or duplicate query data in state. Profile before memoizing.

### Performance and memory acceptance

- Keyboard navigation, visible focus, semantic headings, labels, WCAG AA contrast, screen-reader status announcements. Check at 320, 375, 768, 1024 and 1440 px (D38).
- Test loading, empty, error, success and permission states.
- Targets on a documented representative environment (not guarantees): p75 LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1.
- Profile repeated workspace switches, 20 dialog open/close cycles and 50 board moves. After GC, compare retained objects and heap trends, listener counts and requests. Investigate sustained growth or long tasks and record the evidence. Never claim zero leaks from a single snapshot.
- No secrets or customer data in browser logs.
- Also follow the component, text-overflow, zoom and input standards in [engineering-standards.md](engineering-standards.md) and [validation-standards.md](validation-standards.md).

## 13. Mandatory design-to-implementation workflow

For each feature or page, follow this sequence:

1. Understand the business workflow and user requirements.
2. Inspect existing components and related pages.
3. Define the layout, visual hierarchy and interaction behavior.
4. Identify reusable components and design tokens.
5. Identify responsive behavior and all relevant UI states.
6. Implement the feature using the shared design system.
7. Connect it to existing application logic and APIs.
8. Run linting, type checking and relevant tests.
9. Launch the application and inspect the actual rendered UI.
10. Capture desktop and mobile screenshots using available browser automation tools.
11. Review screenshots for visual quality and usability.
12. Fix discovered issues and repeat verification.

Do not consider a page complete merely because the code compiles.

If browser or screenshot tooling is unavailable, explicitly report that visual verification could not be completed.

## 14. Definition of done

A frontend feature is complete only when:

- It looks like a professional commercial SaaS product.
- It follows the shared design system.
- Visual hierarchy, spacing and alignment are consistent.
- Components are reusable where appropriate.
- All applicable UI states are implemented.
- Responsive layouts have been verified.
- Accessibility requirements have been addressed.
- Existing business functionality remains intact.
- Security and permission boundaries remain intact.
- Relevant automated tests pass.
- Actual rendered UI has been visually reviewed.
- Relevant documentation has been updated.

Never claim that an unverified requirement has passed.

## 15. Documentation and governance

Create or update docs/ui-ux.md as the authoritative frontend design and engineering standard.

Update AGENTS.md to require every future frontend task to follow docs/ui-ux.md.

Maintain documentation for design tokens, component usage, layouts, accessibility, responsive behavior and UI acceptance criteria.

Record important design decisions and deviations.

Update progress.md status and append evidence to review-log.md after each completed implementation phase.

## 16. Initial execution plan

Do not redesign the entire application in one uncontrolled change.

First audit the existing application and prepare an incremental implementation plan:

- Phase 1: Design system and reusable UI foundations.
- Phase 2: Authentication and onboarding.
- Phase 3: Application shell and navigation.
- Phase 4: Dashboard.
- Phase 5: Leads, contacts and companies.
- Phase 6: Sales pipelines and record details.
- Phase 7: Activities, tasks and settings.
- Phase 8: Responsive, accessibility and visual quality audit.

Align these phases with the existing MVP roadmap. Do not implement unapproved future features.

Present the audit findings, proposed visual direction, affected files, implementation plan and unresolved decisions before starting the redesign.

After approval, implement one phase at a time.

Prioritize quality over implementation speed. Build a product that a real business would feel confident using every day.
