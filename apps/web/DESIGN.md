# Design: Folio CRM web app

Status: Approved by the owner with M03-C01 on 2026-12-05; form dialogs, stacked list rows and the combobox choice added by D53 (M04 wireframes). Extracted from the approved frontend standard ([ui-ux.md](../../docs/ui-ux.md), D38) and the tokens in `app/design-system.css`. ui-ux.md stays authoritative for rules; this file fixes the concrete values. Tokens in code must match this file; change both together.

## Brief
- **Users:** owners, admins, managers and reps in small agencies, retailers and B2B teams. Daily work tool, mostly desktop and laptop (1280–1440 px), sometimes a phone between meetings (from 320 px).
- **Key tasks now (M03):** create a workspace, move between workspaces, read and change workspace settings, see and manage members, invite people, organize teams, accept an invitation. Later: lists, records, the pipeline board.
- **Axes:** work tool, not marketing. Medium-compact density, conventional navigation (sidebar plus content), restrained colour, consistency over novelty.
- **References (principles only, ui-ux §2):** Linear for hierarchy and quiet chrome; Attio and HubSpot for CRM structure; Stripe for forms and settings. Nothing is copied.

## Principles
1. **You always know where you are.** The current workspace and your role are visible on every workspace screen.
2. **Quiet chrome, content first.** Neutral surfaces; the accent marks only the primary action, the current navigation item and links.
3. **The server decides.** Hide actions a role cannot use, show read-only fields with a reason, and still expect 403 and 409 from the API.
4. **Every state is designed.** Loading skeletons shaped like the content, empty states with the next step, errors with retry and a request reference.
5. **Real names are long.** Workspace and member names up to 200 characters truncate with the full value reachable; nothing pushes the page sideways.

## Tokens
| Role | Token | Value |
|---|---|---|
| Surface | `--surface` / `--surface-subtle` / `--surface-muted` | `#fff` / `#f7f9fc` (sidebar, page background) / `#f0f4fa` (hover, skeleton) |
| Text | `--ink` / `--ink-muted` / `--ink-subtle` | `#0b203e` (16.3:1) / `#506079` (6.4:1) / `#5f6e85` (5.2:1 on white, 4.9:1 on subtle) |
| Accent | `--action`, `-hover`, `-active`, `-tint` | `#0848d7`, `#063ab2`, `#072e84`, `#e8effd` |
| Semantic | `--success`, `--warning`, `--danger` and `-tint` | `#13653f`/`#e6f4ec`, `#8a5300`/`#fdf3e1`, `#a12636`/`#fbeaec` (each ≥ 5.7:1 on its tint) |
| Borders | `--border` / `--border-subtle` | `#8390a3` for control outlines (3.2:1) / `#dde3ec` for dividers and cards only |
| Brand | `--brand-panel`, `--brand-mark`, `--brand-paper` | `#0a1d39`, `#1178ff`, `#e7f1ff` (auth panel and logo mark) |

- **Type:** Inter, then system UI. App shell base 14 px; auth and onboarding forms 16 px, page headings 28–32 px (`--text-heading`, D67). Scale 12 / 14 / 16 / 18 / 22 px; page titles 22 px semibold, section titles 16 px semibold. Weights 400, 500, 600, 700. Line height 1.5 for text, 1.25 for titles.
- **Space:** 4 px base (Tailwind `--spacing: .25rem`): 4, 8, 12, 16, 24, 32, 48.
- **Radius:** 8 px for controls, menus and panels; 6 px for menu items; full for badges and avatars.
- **Depth:** borders separate regions; one overlay shadow (`--elevation-overlay`) for menus and the drawer only.
- **Motion:** 120 ms for controls, 180 ms for surfaces, ease-out, none under `prefers-reduced-motion`.
- **Layers:** sticky 10, overlay 40, popover 50, toast 60.
- **Breakpoints:** 48 rem (768 px) sidebar appears; 64 rem (1024 px) wider content padding.

## Layout
- **Auth and onboarding (D67):** `AuthLayout` for every screen before a workspace (sign in, registration, verification, recovery, workspace choice, onboarding, invitations). From 768 px a navy brand panel takes 40 % on the left (logo, one message per screen describing what ships, no claims); the form column is 26 rem (416 px), centred. Below 768 px the panel is hidden and the logo sits above the heading. The form is first in the document. Page heading 28–32 px with a muted intro; fields 20 px apart; one full-width primary button (44 px); secondary navigation in a footer under a divider ("New to Folio CRM? Create account"). Outcomes (link sent, verified, link unusable) replace the form with an icon, heading, message and next action, and take focus.
- **App shell (`/w/{workspaceId}/...`):** sidebar 240 px (collapsible to 64 px, icons with tooltips via `title` and accessible names) on `--surface-subtle` with a right divider; header 56 px with page title and user menu; content on `--surface`, padding 24 px (32 px from 1024 px). Forms max 720 px wide; tables and the board use the full width.
- **Sidebar order:** workspace switcher, primary navigation (configuration-driven, permission-aware), then nothing else until features ship.
- **Mobile (< 768 px):** sidebar hidden; a menu button in the header opens the same navigation in a left drawer (focus trapped, Escape closes, focus returns). The switcher lives in the drawer. No horizontal page scroll at 320 px.

## Components
- **Library:** shadcn/ui pattern on Radix primitives (`radix-ui`), Lucide icons, Tailwind utilities mapped to the tokens (no preflight). Primitives in `components/ui`, shared compositions in `components/shared`, domain UI in `features/<module>`.
- **Auth forms (D67):** "Forgot password?" sits at the end of the password label row (`FormField` `labelAction`). New-password fields show the backend rule as a live hint ("Use 12 to 128 characters.", ticked when met). The visibility toggle is an eye icon button inside the field, 44 px, named "Show password" / "Hide password". 429 errors say how long to wait; service errors show the request reference.
- **Buttons:** one primary per view; secondary bordered; ghost for toolbar icons; `danger` (solid `--danger`) only as the confirm button of a destructive dialog. Heights 40 px (32 px small). Label names the action ("Create workspace", "Save changes", "Revoke invitation"). Pending: disabled plus a verb in progress ("Creating…").
- **Forms:** persistent labels above fields, hint text below, error below in danger with `aria-describedby`; an error replaces the hint while it shows. Every required field, in every form, carries a red `*` after its label (D56): `FormField`, `SelectField` and `ComboboxField` add it automatically for `required` (class `label-required`, CSS `content: "*" / ""` in `--danger`, so the label's accessible name stays unchanged; the required state is announced from the input or, for pickers, a visually hidden "Required."). Forms that also contain optional fields add the line "Fields marked * are required." at the top. Fields are checked when the user leaves them (after the tap or click that moved focus has completed, `lib/after-gesture.ts`, so a new message never moves the control being pressed) and again on submit. Fields in one row stay top-aligned: a message grows downward and never moves the neighbouring field (D55). Choices: `ComboboxField` (searchable, `components/shared`) for lists longer than about 15 options or lists of people (country, phone country, members); native `select` only for short fixed lists (roles). Onboarding and Settings → General (currency, time zone, phone country) and a team's "Add a member" use it too. Disabled fields explain why in the hint.
- **Menus:** Radix Dropdown Menu; items 36 px min; current item marked with a check icon and `aria-current`-equivalent text for screen readers.
- **Dialogs (M03-C04):** Radix Dialog, centred, `min(28rem, 100vw - 2rem)`, 24 px padding, overlay shadow. Title 16 px semibold, description muted. Footer: actions right-aligned with the primary last from 768 px, stacked full width below. Destructive confirmations use `role="alertdialog"`, name the effect, focus Cancel first, show the server's error in place and close only after the server confirms. Focus returns to the opener, or to the row's menu button when opened from a menu.
- **Form dialogs (M04, D53):** create and edit forms with more than a few fields use the same dialog at `min(40rem, 100vw - 2rem)`, fields in a two-column grid from 768 px, one column below; full page below 768 px with the primary action in a bottom bar.
- **Tables:** bordered container on `--surface`, header row on `--surface-subtle` in 12 px muted text, 12 px cell padding, dividers `--border-subtle`. Wide tables scroll inside their own keyboard-focusable region (`relative`, so visually hidden labels are clipped); the page never scrolls sideways. Long names and emails wrap, never truncate. Row actions sit in a trailing "⋯" menu named "Actions for {name}". Below 768 px, record lists (companies, contacts, leads) render as stacked rows: the name as a link, then secondary values in muted text; no table (D53).
- **Grids:** a grid whose children have fixed widths (such as `w-64` or `w-80` loading placeholders) sets its column with `grid-cols-1` (`minmax(0, 1fr)`), so a fixed-width child shrinks instead of pushing the page sideways at 320 px.
- **Settings sections:** tabs under the header (General, Members, Teams) with a 2 px `--action` underline on the current page and `aria-current`; they scroll sideways on narrow screens. Lists of things (invitations, team members) use divided rows inside a bordered panel; teams are bordered panels with the add-member form in a `--surface-subtle` footer.
- **Empty states:** dashed `--border-subtle` panel, muted icon, a title, one sentence, and the next action only for roles that may take it.
- **Badges:** roles in neutral; "Erasure scheduled" in warning. Never colour alone: badges always carry text.
- **Feedback:** success toast (polite live region, bottom right, 4 s) only after the server confirms; inline alert for errors with Retry and "Reference: {requestId}".
- **States required:** loading skeleton, empty, error with retry, read-only (permission), conflict (409 reload), session expired (back to sign in).

## Content and voice
- Plain, direct, second person. Sentence case for every label and title.
- Terms: "workspace", "Owner/Admin/Manager/Rep" (capitalized role names), "time zone", "default phone country".
- Currency shown as code plus name ("EUR · Euro"); time zones as IANA name with current offset ("Europe/Berlin (UTC+01:00)").
- Errors say what happened and what to do next; never raw codes alone.

## Do not
- Hero headings, illustrations or marketing copy inside the app.
- Rows of decorative stat cards; charts before there is data.
- Placeholder buttons or links to features that do not exist yet (ui-ux §12).
- Gradients, more than one accent, heavy shadows on resting surfaces.
- Hover-only access to full names or actions.

## Open questions
- Searchable combobox for currency and time zone (ui-ux §J says "searchable"): native select type-ahead now; a combobox needs `cmdk` or a hand-built listbox (owner decision).
- Record pickers (company picker and filters, M04, D53): a hand-built ARIA combobox (input plus listbox, server search, debounced 300 ms), with no new dependency. Currency and time zone stay native selects until the open question above is decided.
- Sidebar collapsed state is per page load, not remembered (no client storage until a reason exists).
