# Decisions

Status: D15–D17 and D24–D40 are accepted (2026-12-04); D41 to D44 are accepted (2026-12-05), and D44 accepts D01, D02, D14 and D22. The rest of D01–D12 are the proposed baseline the project is built on; D13 is in review. D18–D23 come from the design program's Phase 0 assessment ([current state](archive/current-state.md)): D20 is blocked on owner input, D22 is accepted, the rest are in review. D25–D28 come from Phase 2. D31–D37 come from Phase 4; D38 and D39 from Phase 5; D40 from Phase 6; D41 from Phase 7; D42 from Phase 8. D50 is accepted and applied (2026-12-05); D51 is proposed and not applied; D52 accepts D03, D53 approves the M04 wireframes and D54 lets command routes opt in to query parameters and D55 sets the form-field rules (2026-12-05). D58 (sign-up inside the invitation) is proposed and not applied (2026-12-06). D59 (contact lists show a total and numbered pages) is accepted and applied in M04-C02 (2026-12-06). D60 (one input-field table per write operation) is proposed (2026-12-06); its Customers table is applied for review. D61 (lead lists show a total and numbered pages) is accepted and applied in M04-C03 (2026-12-06). D62 (required fields for contacts and leads) is accepted by the owner and applied (2026-12-06).

## How to read this

Each decision records a choice, the alternative given up, and the consequence. **Proposed** means the project currently follows the decision but the owner has not formally accepted it. **In review** means it is waiting for owner review. **Accepted** is written only after explicit owner approval.

## Decisions needing the owner

The owner decisions still open, in the order each one blocks work, are listed only in the [readiness checklist §4](governance/readiness-checklist.md#4-owner-decisions-in-the-order-they-block) (D43).

## Decision register

| ID | Decision | What it means in practice | Trade-off | Status |
|---|---|---|---|---|
| D01 | Shared-schema modular monolith | One application and one database; workspaces share tables but are isolated by workspace ID and row-level security | Low running cost; isolation must be strict and heavily tested | Accepted by the owner 2026-12-05 (D44) |
| D02 | Fixed roles and membership ownership | Owner/Admin/Manager/Rep only; records belong to a member | No custom roles or per-record sharing | Accepted by the owner 2026-12-05 (D44) |
| D03 | Unique active contact email; one currency | Two active contacts cannot share an email in a workspace; one currency per workspace | Shared addresses and multi-currency deferred | Accepted by the owner 2026-12-05 (D52) |
| D04 | Same-origin cookie sign-in with rotating opaque refresh token | Sessions live in secure cookies, never readable by page scripts | Requires CSRF protection and serialized refresh | Proposed (implemented in M02) |
| D05 | Current-state reports; explicit stage probabilities | Reports reflect deals as they are now; each open stage has a set win probability | Reopening a deal changes past period totals | Accepted by the owner 2026-12-07 with constraints (D64); confirm the report definitions again before M08 |
| D06 | Onboarding task created once per deal | Winning a deal creates one onboarding task | Re-winning does not create another | Accepted under D84, 2026-12-12; for the owner's final review |
| D07 | PostgreSQL outbox plus BullMQ with reconciliation | Background work survives crashes | At-least-once: an external email may occasionally be sent twice | Accepted under D84, 2026-12-12; for the owner's final review |
| D08 | Single server (VPS), no high availability | Affordable hosting | A single point of failure; downtime during outages | Accepted by the owner 2026-12-05 (D48): Azure `Standard_B2ats_v2`, Southeast Asia (Singapore), `staging-f.jocode.live`, on the owner's free credits; backup storage and alert channel open |
| D09 | "Folio" provisional brand, restrained UI | Name and look can change | User can revise visual tokens | Proposed |
| D10 | One chore per agent turn, human review gate | Every change is reviewed before the next | Slower, but easier to learn and test | Proposed — in daily use |
| D11 | Local mail catcher until M07, then durable email | Real email only from M07 | No production release before M07 | Proposed (local part implemented) |
| D12 | API defaults and field limits defined in contracts | Exact payloads are fixed per chore | Reviewed before each implementation | Proposed |
| D13 | Modular contract-first OpenAPI | API is designed in YAML first; types generated | Generated-file churn; needs runtime tests | In review |
| D14 | Bounded contexts inside one modular monolith | Strict module ownership enforced by CI | One DB role cannot enforce all ownership; review still needed | Accepted by the owner 2026-12-05 (D44) |
| D15 | Design the full product, with depth set by release class | MVP modules get full specifications; Post-MVP modules get boundary charters; Advanced gets catalogue entries. Nothing beyond the MVP is built without a later approval | Future modules are less detailed and may need rework when scheduled | Accepted by the owner 2026-12-04 |
| D16 | Each milestone waits only for its own specifications | M03 starts once Tenancy and Audit are specified and approved, not after the whole design | Later design work may change an earlier module, requiring a forward migration | Accepted by the owner 2026-12-04 |
| D17 | Reconcile documentation incrementally | Existing docs keep their paths; new kinds of content get new files; no duplicates | The tree differs from the brief's target layout | Accepted by the owner 2026-12-04 |
| D18 | Keep existing IDs; add prefixes only for new artifact types | `Rnn`, `Mnn`, `Dnn` stay; `MOD-`, `REQ-`, `US-`, `AC-`, `BR-`, `EVT-`, `TC-` are added | Two ID styles coexist | In review (applied to Phase 0 outputs) |
| D19 | Decision status vocabulary | Proposed, In review, Accepted, Rejected, Superseded, Blocked. Owner-stated facts are recorded as Confirmed requirements, not decisions | Brief's "Approved" is written "Accepted" here | In review (applied) |
| D20 | MVP target customer segments | Which businesses the MVP must serve well | — | Blocked: needs owner input |
| D21 | Departments, custom roles and record sharing are Post-MVP | MVP keeps fixed roles and teams (D02); departments arrive as a Tenancy extension | Multi-department organizations are served only through teams in the MVP | In review |
| D22 | One database pool and transaction runner per process | Contexts share one pool and one unit of work instead of creating their own | Small refactor of the auth and health providers in M03-C02 | Accepted by the owner 2026-12-05 (D44) |
| D23 | Derive client address from an explicit trusted-proxy list | Rate limits key on the real client, not the proxy | Misconfiguration can let clients spoof addresses; needs deployment tests | Accepted by the owner 2026-12-05 (D48) |
| D24 | Product scope and release plan (Phase 1 gate G1–G8) | MVP is CAP-001–CAP-023 unchanged; CSV import first after the MVP; workspace export and deletion release-gating before real customers unless legal review says otherwise; no operator console in the MVP; four Post-MVP waves; accounting, payment processing, bulk sending, telephony and e-signature outside the product | Import and erasure are not in the MVP demo; billing timing depends on the business model | Accepted by the owner 2026-12-04 |
| D25 | Workspace erasure is the only hard delete | An Owner can have a whole workspace erased; an erasure ledger is re-applied after any backup restore | Erased data survives in backups for up to 30 days | Accepted by the owner 2026-12-04 |
| D26 | Secret-bearing emails mint their secret at send time | Invitation, verification and reset links are created by the delivery handler, never stored in events or queues | A retried send invalidates the earlier link | Accepted by the owner 2026-12-04 |
| D27 | MVP dependency order and loop resolutions | Actor context from the request pipeline; Audit depends on nothing; Tenancy owns a currency lock that Sales sets | One extra workspace column; pipeline step is mandatory for every controller | Accepted by the owner 2026-12-04 |
| D28 | Emit an event only when a consumer is approved | MVP emits deal-won and email-delivery events only | Later consumers need a producer change first | Accepted by the owner 2026-12-04 |
| D29 | Workflow decisions W1–W11 (Phase 3 gate) | No server-seeded pipeline; two-decimal currencies; idempotent workspace creation in M03; invitation, re-invite, team-manager and departure rules; lead duplicate hints; conversion ownership; erasure mechanics; timeline composition | Idempotency moves to M03; one accepted email-existence disclosure; erasure needs a roadmap chore | Accepted by the owner 2026-12-04 |
| D30 | Identity and Tenancy specifications approved | Identity documents built behaviour; Tenancy fixes M03's requirements, data, operations and role matrix, including the rules it settled and its initial rate limits | Rate limits are starting values, tuned from traffic | Accepted by the owner 2026-12-04 |
| D31 | Pre-membership access through context-keyed RLS policies | Listing one's workspaces, creating a workspace and looking up an invitation use narrow row-level-security policies keyed on transaction settings, with no privileged role or function | Three extra policies to test; settings must only come from verified sources | Accepted by the owner 2026-12-04 |
| D32 | Audit and Platform specifications, M03 threat model, and Tenancy additions P-1 to P-3 approved | Audit and Platform sections 1–6 are buildable; CSRF and stored-XSS criteria and a per-user invitation limit join Tenancy | Platform sections 7–10 still need approval before their milestones | Accepted by the owner 2026-12-04 |
| D33 | Customers and Leads specifications, workspace phone region (TA-1), `libphonenumber-js`, self-claim correction | M04's records, rules and operations are fixed; phone numbers default to a workspace region; nobody claims unassigned records for themselves | One new production dependency in web and API | Accepted by the owner 2026-12-04 |
| D34 | Sales specification and M04–M05 threat sections approved | Pipelines, deals, board, close and reopen rules are fixed for M05; threats for M04 and M05 are accepted with their tests | Platform §7 still needed before M05-C04 | Accepted by the owner 2026-12-04 |
| D35 | Platform §7–9, Engagement specification, TA-2 and M06–M07 threats approved | Background events, email delivery, purges, activities, tasks, reminders and the onboarding task are fixed for M05–M07 | Duplicate emails after a crash remain possible (accepted) | Accepted by the owner 2026-12-04 |
| D36 | Analytics specification, TA-3 query compiler and M08 threats approved | Filters, search, dashboard and reports are fixed for M08; the compiler lives in Platform; owners gain query, search and aggregate capabilities | D05 must still be confirmed before M08 | Accepted by the owner 2026-12-04 |
| D37 | Workspace erasure (Platform §10), TA-4, erasure threats and Post-MVP charters approved | The erasure run, its external ledger copy and restore step are fixed; later modules have agreed boundaries | Erasure still needs the waiting period (W10) and backup location (D08) | Accepted by the owner 2026-12-04 |
| D38 | Frontend foundation, test widths, UI document merge and early staging | shadcn/ui on Radix, Lucide and Tailwind mapped to the existing tokens; support from 320 px; one frontend standard (ui-ux.md); staging as soon as hosting is chosen | New production dependencies in the web app; staging adds hosting cost earlier | Accepted by the owner 2026-12-04 |
| D39 | Observability standard, deployment and operations document, and standards index approved | Logging, metrics, alerts, release, backup and restore procedures are fixed; provider-specific parts wait for D08 and D11 | Thresholds are starting values | Accepted by the owner 2026-12-04 |
| D40 | Phase 6 consistency corrections (packages A–D) | 24 corrections applied: missing capabilities, one layering fix, one status code, two screen states, new criteria, resolved open items, single sources for columns and routes | Many approved documents edited in one change | Accepted by the owner 2026-12-04 |
| D41 | Phase 7 revised roadmap, chore prompts and traceability matrix | Idempotency and the request pipeline in M03; staging from M03 (M03-C05); daily purges (M07-C05); new M11 for workspace erasure before real customers; each acceptance criterion owned by one chore; R01 traced to OBJ-05; TC-ANL-006 runs in M08-C04 and M09-C04; REQ-IDN-005 and 006 accepted without written criteria | Estimate rises to 25–35 focused days; 45 chores instead of 40 | Accepted by the owner 2026-12-05 |
| D42 | Phase 8 governance, final validation and design readiness | Change management, session handoff and readiness checklist adopted; AGENTS.md and CLAUDE.md updated; packages E (deployment gates, bookkeeping) and F (five CSRF criteria) applied; the eight reviewer perspectives confirmed; design readiness accepted | Implementation now waits only on owner decisions; staging and production also wait on D23 | Accepted by the owner 2026-12-05 |
| D43 | Post-design consistency corrections (package G) and identifier legend | Ten stale or contradictory statements corrected without changing behaviour; every ID family defined in one glossary table; the P- and W collisions resolved by qualifier, not renumbering | Ten approved documents edited in one change; one edit touches the living table at the top of decisions.md | Accepted by the owner 2026-12-05 |
| D44 | Owner accepts D01, D02, D14 and D22; M02-C04 approved | The tenancy model, fixed roles, bounded contexts and shared pool are accepted as written; M02 is closed | M03-C01 still waits on the owned-workspace cap (W3) | Accepted by the owner 2026-12-05 |
| D45 | Per-user cap on owned workspaces (W3) is 10 | A user can hold the Owner role in at most 10 workspaces; creating an eleventh is refused | Agencies with more than 10 client workspaces need another owner or a later change | Accepted by the owner 2026-12-05 |
| D46 | Tenancy audit actions; Identity gaps I-4 and I-5 closed | Tenancy declares four audited actions and their fields (BR-TEN-025); Retry-After reports the remaining window; one pool per process | Teams and invitation actions are declared later, with M03-C04 | Accepted by the owner 2026-12-05 |
| D47 | Team and invitation audit actions, and M03-C04 behaviour choices | Tenancy declares ten more audited actions and their fields (BR-TEN-025); resending an Admin invitation needs the Owner role; a repeated accept returns 400 as AC-TEN-033 says | WF-02's retry row says a repeated accept returns the membership; it needs correcting if this is accepted | Accepted by the owner 2026-12-05 |
| D48 | Owner chooses Azure for hosting (D08) and accepts D23 | Staging and production run on one Azure virtual machine in Southeast Asia (Singapore), paid from the owner's Azure credits; client addresses come from forwarding headers only via configured proxies | 1 GiB of memory is tight for five containers; what happens when the credits end, backup storage and alert channel are still open | Accepted by the owner 2026-12-05 |
| D49 | M03-C05 accepted on the local staging rehearsal | The staging skeleton counts as done when the full stack passes its smoke tests locally behind Caddy; the first Azure deploy is deferred to when the owner chooses, at the latest before M10 | No staging server exists yet, so a deploy has never run on a real host | Accepted by the owner 2026-12-05 |
| D50 | A stage blocks archiving only while it holds open deals | Owner and Admin can archive a Won, Lost or Open stage once no open, non-archived deal is in it; closed deals keep their stage and stay in reports by category | Closed deals point at an archived stage, so lists and history must show archived stage names | Accepted by the owner 2026-12-05 |
| D51 | Configurable lead statuses inside fixed categories (Post-MVP) | Each workspace names and orders its own lead statuses; every status belongs to one fixed category, and the rules and reports use the category | A new capability with migration, conversion and report impact; the MVP keeps the fixed statuses of BR-LEA-013 | Proposed 2026-12-05 |
| D52 | Owner accepts D03 | An active contact's normalized email is unique in its workspace; each workspace has one currency, locked after its first deal. M04 is unblocked | Contacts sharing an address such as `info@` cannot both hold it; multi-currency stays Advanced (CAP-124) | Accepted by the owner 2026-12-05 |
| D53 | M04 wireframes approved with their drawn defaults | Tables wrap long values; archived records stay editable; the phone input arrives in M04-C01; wider form dialogs, stacked rows on phones, a hand-built record combobox; a fixed lead display-name order | `libphonenumber-js` lands one chore earlier; DESIGN.md gains three patterns | Accepted by the owner 2026-12-05 |
| D54 | A command route may opt in to named query parameters | The CSRF and Origin checks are unchanged; an unsafe workspace route can accept only the query names it declares (archive takes `expectedVersion`), and validates them itself | Each opt-in widens accepted input on one route; a route test lists every opt-in | Accepted by the owner 2026-12-05 |
| D55 | Form fields: required marker, check on leave, top-aligned rows, searchable long lists | Required fields are marked; errors appear when a field is left and replace its hint; rows never shift; long lists and member lists use a searchable picker | Settings currency and time zone keep native selects until that screen is touched | Accepted by the owner 2026-12-05 (with M04-C01) |
| D56 | Every required field shows a red asterisk | All forms mark required fields with a red `*` automatically; forms with optional fields explain the marker | Sign-in and registration labels now carry the marker too | Accepted by the owner 2026-12-05 |
| D57 | Company lists show a total and numbered pages | `listCompanies` returns `total` (visible matches only) and accepts `page`; the list shows "Showing 21–40 of 342" and page numbers | One count query per page; deep pages use OFFSET, slower than cursors on very large lists | Accepted by the owner 2026-12-05 |
| D58 | Sign-up inside the invitation | An invitee without an account sets their name and password on the invitation page; one transaction creates the verified user, accepts the invitation and starts a session. Existing users sign in and accept as today | The invitation link becomes proof of email ownership for that address: a forwarded or leaked link alone can now create the account and join (accepted risk, TM-07) | Proposed 2026-12-06 |
| D59 | Contact lists show a total and numbered pages | `listContacts` returns `total` (visible matches only) and accepts `page`, as D57 does for companies; the contact list shows "Showing 21–40 of 342" and page numbers | One count query per page; deep pages use OFFSET | Accepted by the owner 2026-12-06 (with M04-C02) |
| D60 | One input-field table per write operation | Each module specification lists, per write operation, which input fields are required, optional, group-required or conditionally required; contracts and forms are checked against it | One more table per specification; a drift test and a form helper to build in a later chore | Proposed 2026-12-06 (Customers table applied for review) |
| D61 | Lead lists show a total and numbered pages | `listLeads` returns `total` (visible matches only) and accepts `page`, as D57 and D59 do; the lead list shows "Showing 21–40 of 342" and page numbers | One count query per page; deep pages use OFFSET | Accepted by the owner 2026-12-06 (with M04-C03) |
| D62 | Required fields for contacts and leads | A contact or lead needs a last name and an email or phone; a lead's company name stays optional (B2C). Each module specification's §G "Input fields" table lists what every write operation requires | Fewer quick captures without contact details; records created earlier are completed on their next edit; the database check follows once they are | Accepted by the owner 2026-12-06 |
| D63 | How duplicate hints match | A company is suggested when its domain equals the typed one or its name starts with the typed name (case-insensitive); contacts and leads by equal normalized email or equal E.164 phone; hint queries accept `phoneRegion`; a value that cannot be read yet matches nothing instead of failing | "Northwind Traders Ltd" does not suggest "Northwind Traders", and "Traders" suggests nothing; contains-matching would be noisier | Accepted by the owner 2026-12-07 (with M04-C04) |
| D64 | D05 and D50 accepted with architectural constraints | Current-state reports for the MVP with their limits written down; an append-only deal lifecycle history (create, amount, stage, close, reopen) with snapshots, written in the same transaction; fixed Won 100 and Lost 0 probabilities; stages and pipelines never deleted and categories never changed; nothing new in archived stages; closed deals grouped by category; `STAGE_HAS_DEALS` reports a count; Sales and Analytics stay loosely coupled | One more history row per amount change and a slightly wider history table; historical reports, snapshots and learned probabilities wait for a later decision but need no Sales redesign | Accepted by the owner 2026-12-07 |
| D65 | Archived leads are not directly convertible | `convertLead` on an archived lead returns 409 `LEAD_ARCHIVED` and changes nothing; the user restores it first. Archival stays independent of status; a restored Converted lead stays final (409 `LEAD_FINAL`). Checked under the lead row lock, in the service and the UI (BR-LEA-021, AC-LEA-035) | One more restore step before converting an archived lead | Accepted by the owner 2026-12-08 (with M05-C03) |
| D66 | Archived deals do not move, close or reopen | `moveDeal` and `reopenDeal` on an archived deal return 409 `DEAL_ARCHIVED` and change nothing; the user restores it first. Same gate as D65 for leads; keeps closes (and `deal-won` events) off deals hidden from the board and reports | One more restore step; the deal detail hides Move, Close and Reopen on archived deals | Accepted by the owner 2026-12-08 (with M05-C04) |
| D67 | Auth screens refined on the shared layout | One `AuthLayout` (brand panel from 768 px at 40 %, logo above the form below), 26rem form column, 28–32 px headings, icon password toggles, the backend's 12–128 character rule shown as a live hint, blur validation, outcome views that take focus, Retry-After and request references in errors. No API, contract, schema or security change | Changes approved DESIGN.md values (28rem column, per-page panel widths, compact navy header on mobile) | Accepted by the owner 2026-12-08 (with the auth UI refinement) |
| D68 | Verification, post-login and onboarding refinement | "Check your email" view with the address, resend (repeat of the same registration, server limit unchanged) behind a 60 s client pause, spam guidance and address correction; distinct confirmation, success and unusable-link views; /login sends a signed-in user straight on; one active workspace opens directly; onboarding step indicator, calling codes, a currency *offered* from the browser region, phone country only from an explicit locale region. No API, contract, schema or business-rule change; four API proposals listed for the owner | Changes ui-ux §4 note; amends nothing approved in Identity or Tenancy | Proposed 2026-12-08, awaiting the owner |
| D69 | Code comments explain why | Comments state rules, constraints, races and trade-offs the code cannot show, in one to three lines; TSDoc where an export's contract is not in its signature. Production code cites at most the `BR-*` rule a check enforces; no chore, milestone, requirement, criterion, decision or section IDs, doc paths, history or plans. Tests keep `TC-*`/`AC-*` (testing.md traceability) | Code no longer links each line to its requirement; that link lives in the traceability matrix and tests | Proposed 2026-12-09 at the owner's request, applied for review |
| D70 | Loading-state architecture | Five loading categories, each with one owner: session gate, route `loading.tsx` per workspace section, component skeletons, `Button pending` for actions, silent background refresh. A failed refresh keeps the data shown unless the server's answer is authoritative (403/404/409). Offline loads fail visibly. Shared presentation primitives; no global loading state, delays or new library | Adds ui-ux §10 "Loading state and async UI", an architecture.md section and an AGENTS.md rule; changes no approved specification, contract or business rule | Proposed 2026-12-09, awaiting the owner |
| D71 | Motion scale and overlay motion | One motion scale (120/150/200/250 ms, standard/enter/exit curves) in the design-system tokens; overlays animate in and out through shared `motion-*` keyframe classes on Radix `data-state`, nothing in feature code; the sidebar width and labels transition; reduced motion turns every animation off. Fixes two design-system defects found on the way: Tailwind's theme mapping redefined `--radius-control` as itself (square corners app-wide), and dialogs opened without a trigger lost focus on close | Step 1 of the owner's shell refinement request (2026-12-09). Updates `apps/web/DESIGN.md` and ui-ux §10 and §12 motion rules; changes no specification, contract, authorization or business rule | Proposed 2026-12-09, awaiting the owner |
| D72 | Grouped sidebar and workspace switcher | Navigation grouped under Workspace, Customers, Sales and Administration from configuration, filtered by permissions; collapsed, headings take no space; tooltips for collapsed items; the collapsed state remembered on the device (`localStorage`); a redesigned switcher (roles, current row, scrolling list, owner cap reflected, loading and failure states) | Step 2 of the owner's shell refinement request (2026-12-09). Updates `apps/web/DESIGN.md` and ui-ux §6; changes no specification, contract, authorization or business rule | Proposed 2026-12-09, awaiting the owner |
| D73 | Header breadcrumb and user menu | Breadcrumb of group, section and page or record kind, with the section linking back; the group step hidden below 768 px; a user menu with a shared avatar, full name and email that wrap, and only implemented account actions (Sign out) | Step 3 of the owner's shell refinement request (2026-12-09). Updates `apps/web/DESIGN.md`; changes no specification, contract, authorization or business rule | Proposed 2026-12-09, awaiting the owner |
| D74 | Workspace home getting-started steps | The static "workspace is ready" panel becomes four first steps whose status comes from real data (contacts, an active pipeline, other active members, pending invitations), shown and linked by permission, with loading and failure per step; the home page moves to a `features/home` composition feature | Step 4 of the owner's shell refinement request (2026-12-09). Updates `apps/web/DESIGN.md`; one TC-TEN-009 assertion pair follows the new copy; changes no specification, contract, authorization or business rule | Proposed 2026-12-09, awaiting the owner |
| D75 | Activities: C01 interpretations | `getTimeline` arrives in C01 for the record's own activities (C02 adds W11 composition); permission names `activities.read`, `.log`, `.update` (all roles) and `.archive` (Owner, Admin); editing an archived activity is 409 `ACTIVITY_ARCHIVED`; refusal order 404, 403, 409; logging on archived but visible records allowed; single-line subject, server-clock 5-minute rule; Leads and Sales gain `assertVisible`; Activity section on the four detail pages | M06-C01 needed choices the Engagement specification leaves open; none changes a stated business rule | Accepted by the owner 2026-12-11 with M06-C01 |
| D76 | Timelines: C02 interpretations | Of more than 500 visible related records, deals come before contacts, each newest-created first; only visible records count; archived and closed ones count. `getTimeline` adds `fromLead` per item and `relatedHistoryTruncated` per page (additive). W11 read literally: no company lead history, no contact deals, nothing transitive. `convertedLeadsFor` takes a `limit`. Related items show a kind badge ("From lead") and a link, without record names | M06-C02 needed choices the Engagement, Leads and TA-2 texts leave open; none changes a stated business rule | Accepted by the owner 2026-12-11 with M06-C02 |
| D77 | Test concurrency and lint scope | `pnpm test` runs at most 3 test files at once (`--test-concurrency=3`); Biome lint excludes the untracked `design/` mockups folder | The full suite exhausted the 5-connection pool under 7 parallel files; `design/` holds owner mockups, not product code | Accepted by the owner 2026-12-10 |
| D78 | Visual refresh to the approved mockups | The web app takes the look of `design/mockups`: cool gray canvas, near-white panels, deep blue accent `#1f4fd1`, teal for information, IBM Plex Sans self-hosted through `next/font`, radius by nesting level, 36 px desktop controls, three page measures, a fact rail beside the timeline on record pages, the pipeline-ledger board, a "Settings" heading over its tabs, and the sign-in form on the left of a deep blue panel with a capture of the real board. The Folio logo keeps its colours and shape. Unbuilt mockup features stay out | Owner request 2026-12-11. Replaces the approved navy/indigo palette, Inter, 40 px controls, the left brand panel and dashed empty states in `apps/web/DESIGN.md` and ui-ux §4; the account menu stays in the header (D73), not the mockups' sidebar footer. Changes no specification, contract, authorization, business rule or data | Proposed 2026-12-11 at the owner's request, applied for review |
| D79 | Sign-in opens a workspace; QA and slow-network fixes | Sign-in opens the workspace last used in this browser, otherwise the first; onboarding only with none. A finished getting-started checklist leaves Home. List state changes the URL in the browser, and typed input is confirmed before it is discarded | Owner reports 2026-12-11. Replaces D68 item 3 (the choice among several) and D74 (the checklist stays). No API, schema, permission or business rule | Proposed 2026-12-11 at the owner's request, applied for review |
| D80 | Earliest date for activities and expected close dates | An activity's time and a deal's expected close date are 1 January 2000 or later; earlier is 400. Stored values are kept | Owner decision 2026-12-11; amends BR-ENG-010 and BR-SAL-015 | Accepted by the owner 2026-12-11; implementation in review |
| D81 | shadcn controls, mockup skeletons, drag-and-drop library | Every form control is a shadcn component; loading states follow the mockups; the board drags with `@dnd-kit/core`; dates use `react-day-picker` | Owner request 2026-12-11. Two new web dependencies. No API, schema, permission or business rule | Proposed 2026-12-11 at the owner's request, applied for review |
| D82 | Tasks: C03 interpretations | Edit rights on a task follow target visibility; `listTasks` lists the caller's own tasks, one visible record's, or (Owner, Admin) any, else 400; `priority` filter added; reminders (M06-C04) and the Unassigned tab (M07-C04) left to their chores; a combined edit writes `task.updated` and `task.reassigned`; Tenancy gains `memberActor`, Leads and Sales `summaries`; AC-ENG-022 proven in the browser | M06-C03 needed choices the Engagement specification leaves open; the specification wins over the mockup. None changes a stated business rule | Accepted under the standing approval 2026-12-12 (D84) |
| D83 | 12-hour times, as in the mockups | Times show as "4:00 PM EST" (12-hour clock, capital AM/PM, US zone short name where one exists, else "GMT+6"); dates stay day-first; the date-and-time field shows and accepts 12-hour times and still accepts 24-hour typing | Owner request 2026-12-11. No API, schema, permission or business rule | Accepted under the standing approval 2026-12-12 (D84) |
| D84 | Autonomous delivery for M06 to M11 | Every remaining chore is approved in advance; the agent commits locally by purpose, may add non-architectural dependencies, and checks its own work; the owner reviews the whole product at the end. Stop list: production, spending, push, destructive data changes, legal questions, architecture changes | Owner instruction 2026-12-12; overrides the review gate in AGENTS.md until withdrawn. See [autonomous delivery](governance/autonomous-delivery.md) | Accepted by the owner 2026-12-12 |
| D85 | Reminders: C04 interpretations | Reminder commands return the task; a reminder cancelled by a member or by reassignment has its own reason; a due-time change leaves reminders alone; a task shows at most 20 reminders; My Tasks explains reminders that were not sent | Fills points the specification leaves open; WF-08 step 3 corrected to match BR-ENG-017 | Accepted under the standing approval 2026-12-12 (D84) |
| D86 | Background processing: C01 interpretations | The worker starts the API package's modules through one exported entry; job IDs use `.`; global events have their own database context; the relay role cannot read payloads; `bullmq` 6.7.13 added | Accepted under D84, 2026-12-12 |
| D87 | Reminder delivery: C02 interpretations | Finding overdue reminders uses a narrow cross-workspace policy; attempts are counted in the database; the email links to My Tasks; a workspace waiting for erasure sends nothing | Accepted under D84, 2026-12-12 |
| D88 | Email: C03 interpretations | One SMTP adapter works with any provider (D11 stays open); emails are built from blocks that are always escaped; sign-up no longer fails when email is away; a new link ends the earlier ones; `nodemailer` 10.6.6 added | Accepted under D84, 2026-12-12 |

## Adding a decision

Append. Never overwrite history. Record the date, context, alternatives, choice, consequences and approval. Changing a decision means adding a new one that supersedes it.

Pending owner selection before any deployment: external email provider, domain, hosting credentials and budget. These documents do not validate any live infrastructure.

## Decision records

The detailed records for D13 and D14 follow, unchanged. Records for D01–D12 were written retroactively in design program Phase 2 (2026-12-04) and appear after D24; they describe the decisions as already followed and change none of them.

## D13 · Modular contract-first OpenAPI · 2026-12-02

**Decision for review.** Adopt OpenAPI 3.0.3 for the existing v1 API. The legacy generator emitted 3.0.0. Staying in the 3.0 schema dialect preserves current nullability and schema semantics across Swagger UI, Redocly, openapi-typescript and oasdiff. Revisit 3.1 if the API requires its JSON Schema features and the runtime validator supports them.

The growing decorator-generated document couples design review to Nest builds. An independently edited JSON file would duplicate authorship. Module YAML provides one reviewable source, while committed JSON and generated TypeScript support reproducible builds, diffs against earlier revisions and offline consumers. The cost is generated-file churn and the need for independent runtime tests. Keep the working Nest and frontend paths during migration, verify wire parity, then replace their inputs in one approved application change. The selected tool versions are pinned in the workspace and diff script. Owner approval for application cutover is pending.

## D14 · Bounded contexts inside one modular monolith · 2026-12-02

**Status:** accepted by the owner 2026-12-05 (D44); previously implementation and standards in review. Keep local calls, one PostgreSQL migration journal and the existing process layout. Group functionality by business invariants according to the context map. Contexts expose narrow public contracts. Asynchronous effects use versioned events and the transactional outbox at the scheduled milestone. The Strangler Fig migration path keeps the public contract stable and changes the adapter or routing only when extraction is justified.

**Trade-offs.** A single database preserves atomic conversion, composite foreign keys and tenant-scoped transactions. One runtime DB role cannot enforce all code ownership boundaries. Scoped schema imports and CI prevent common mistakes. SQL and permission review plus real database tests remain necessary. Process-per-context deployment would increase operational and consistency costs now. A generic service/repository framework would hide ownership and add little value for the current five endpoints.

**Inspection and incremental remediation**

| Finding in the current checkout | Action and review point |
|---|---|
| The API composition root imported four auth implementation classes and wired health providers directly. | Fixed in this change. Each context registers private providers in its Nest module. The root imports the modules. |
| Registration consumed the aggregate database schema export. All four existing tables belong to auth. | Moved the declarations to the auth-owned schema and switched registration to its scoped export. Drizzle still generates one journal. Keep the old package export compatible with the four auth tables only. The boundary test rejects new production use of that path. |
| Registration imports an HTTP DTO, constructs HTTP-specific errors and depends directly on the local mail adapter. | These are internal coupling points inside auth. When migrating the auth DTO under D13, use an auth command type and map domain failures at the controller. At the approved M07 delivery change, bind the local and durable delivery mechanisms behind an auth-owned capability. Preserve retry behavior and the post-commit delivery boundary. |
| Health and auth can obtain a general database handle. Raw SQL can bypass schema-import rules. | Health currently only pings. Review all SQL in consuming contexts. At M03 verify restricted DB roles, tenant context and pool reuse. At M08 require owner-scoped reads and inspect any shared read projection and its plan. |
| `packages/contracts/src/auth.ts` contains shared wire validation. The event workspace has no implemented event contract. | Keep field-shape validation shared. Keep password hashing, verification transitions and permission decisions in identity. At M05 define the producer's first real event and atomic outbox write. At M07 test old-version replay and duplicate handling with the real consumer. |

No foreign business-table query was found in current production code. The static gate cannot establish authorization correctness, event compatibility, SQL ownership or atomicity on its own. Human approval is pending before further remediation.

## Design program decisions (Phase 0) · 2026-12-04

Context for all of these: the owner's design brief of 2026-12-04 asks for a full-product architecture and specification set. The [Phase 0 assessment](archive/current-state.md) found where the brief and the current repository disagree. Each record lists the problem, alternatives, choice, trade-offs, consequences, affected modules and migration impact. None is accepted until the owner says so.

## D15 · Design program scope and depth · 2026-12-04

**Problem.** The brief asks to design the whole product. [Requirements](requirements.md#out-of-scope-for-the-mvp) say deferred features are not designed, and the roadmap calls for a separate design discussion (F02). Detailed specifications for features years away go stale and invite premature implementation.

**Alternatives.** (a) Full specification depth for every module. (b) Design the MVP only, as today. (c) **Depth by release class.**

**Choice (recommended).** (c). MVP modules get the full A–N specification template. Post-MVP modules get a boundary charter: purpose, actors, owned data, public contracts and events, dependencies, extension points, open questions. Advanced capabilities get a catalogue entry with business value and dependencies. This program is the "separate design discussion" the roadmap requires. Designing a feature does not authorize building it.

**Trade-offs.** Post-MVP charters need a second, detailed pass before implementation. In exchange, the MVP stays small and boundaries for later modules are known now.

**Consequences.** Requirements' "deferred features are not designed" becomes "deferred features are designed to charter depth and are not implemented". That wording changes in Phase 1 after acceptance.

**Affected modules.** All. **Migration impact.** None. **Status.** Accepted by the owner 2026-12-04. Requirements and the roadmap were updated accordingly.

## D16 · Milestone-scoped design gating · 2026-12-04

**Problem.** The brief forbids implementation before specifications are approved; the active plan's next chore is M03-C01 (F03).

**Alternatives.** (a) Pause all implementation until Phase 8. (b) Continue M03 now and design around it. (c) **Gate each milestone on the specifications it needs.**

**Choice (recommended).** (c). A milestone starts only when its modules' specifications, the workflows they take part in and their open-rule checklist are approved. For M03 that means Phases 1–2, the workspace lifecycle workflows, the Identity, Tenancy and Audit specifications and the threat model. M02-C04 approval is unaffected.

**Trade-offs.** A later module's specification may expose a needed change in an earlier one, costing a forward migration. Option (a) avoids that but delays all delivery by the whole design effort. Option (b) repeats the current gap: implementation decided rules the documents never stated.

**Affected modules.** All MVP modules. **Migration impact.** None now. **Status.** Accepted by the owner 2026-12-04.

## D17 · Incremental documentation reconciliation · 2026-12-04

**Problem.** The brief proposes a nested `docs/` tree; the repository has flat canonical documents that were just rewritten and are linked from agent instructions, the review log and commits (F07).

**Alternatives.** (a) Restructure now. (b) **Keep existing paths; add new files only for new kinds of content; at most one restructuring change after Phase 8.**

**Choice.** (b), applied to Phase 0 outputs because it is reversible. The full mapping is in the [reconciliation plan](planning/design-program.md#documentation-reconciliation-plan).

**Trade-offs.** The tree is not the brief's exact shape. No links break and nothing is duplicated.

**Status.** Accepted by the owner 2026-12-04.

## D18 · Identifier scheme · 2026-12-04

**Choice.** Keep `Rnn`, `Mnn`, `Mnn-Cnn` and `Dnn`, which serve as the brief's requirement, milestone and ADR IDs. Add `MOD-`, `REQ-<CODE>-`, `US-`, `AC-`, `BR-`, `EVT-` and `TC-` for new artifact types ([scheme](planning/design-program.md#identifier-scheme-d18)). Renumbering D01–D14 as `ADR-0001…` was rejected: it would break references in commits and the review log for no gain.

**Amendment (Phase 1, 2026-12-04).** Adds `OBJ-nn` (business objectives), `P-nn` (personas) and `CAP-nnn` (capabilities) to the scheme. Capability IDs are deliberately independent of module codes.

**Amendment (Phase 3, 2026-12-04).** Adds `WF-nn` (workflows, numbered as in the design brief) and `WF-nn.ACn` (workflow acceptance criteria).

**Status.** Accepted by the owner on 2026-12-31 (applied).

## D19 · Decision status vocabulary · 2026-12-04

**Choice.** Statuses are Proposed, In review, Accepted, Rejected, Superseded and Blocked. The brief's "Approved" is written "Accepted", matching existing usage. Owner-stated facts, such as the Build now / Build later lists, are recorded as confirmed requirements rather than as decisions.

**Status.** Accepted by the owner on 2026-12-31 (applied).

## D20 · MVP target customer segments · 2026-12-04

**Problem.** Requirements name agencies, retailers and small B2B teams. The brief adds education consultancies, travel and overseas agencies, service businesses and multi-department organizations (F04). Segments drive personas, default pipelines, lead sources and terminology.

**Needed from the owner.** Which segments the MVP must serve well, and which are later. Recommended default if no answer: keep the current segments for the MVP and treat the new ones as Post-MVP design inputs, served by configurable pipelines and lead sources rather than industry-specific features.

**Status.** Blocked: needs owner input. Phase 1 can start, but vision and personas cannot be finalized.

## D21 · Departments, custom roles and record sharing are Post-MVP · 2026-12-04

**Problem.** The brief asks for teams and departments and department-based routing. D02 fixes four roles and team-based manager scope.

**Choice (recommended).** The MVP keeps D02 unchanged. Departments, custom roles and per-record sharing are a Post-MVP Tenancy extension. Phase 2 checks that the MVP membership and team model can be extended without rewriting record ownership (`owner_membership_id`).

**Trade-offs.** A multi-department organization must model departments as teams in the MVP.

**Affected modules.** Tenancy, plus every record-owning module's visibility policy. **Migration impact.** Additive later. **Status.** Accepted by the owner on 2026-12-31.

## D22 · One database pool and transaction runner per process · 2026-12-04

**Problem.** `Registration`, `Sessions` and the health module each create a PostgreSQL pool, and two Redis clients exist (F17). M03 requires transaction-local tenant context and cross-context units of work on one connection.

**Choice.** One pool, one Redis client and one transaction runner per process, provided by infrastructure and injected into contexts. The pool limit is set per process and documented alongside the worker's.

**Trade-offs.** A small refactor of built code, done inside M03-C02 (tenant transaction context) where it is needed anyway. Not a separate chore.

**Affected modules.** Identity, Health, all future contexts. **Migration impact.** None (no schema change). **Status.** Accepted by the owner 2026-12-05 (D44).

## D23 · Client address from an explicit trusted-proxy list · 2026-12-04

**Problem.** Rate limits key on the socket address (F18). Behind the HTTPS proxy, every client would share one key.

**Choice.** Derive the client address from forwarding headers only when the immediate peer is in a configured trusted-proxy list. Never trust forwarding headers by default. Test locally with a proxy in front of the API.

**Trade-offs.** One more required production setting; a wrong value allows address spoofing, so startup validation rejects an empty list in production.

**Affected modules.** Identity, future general API rate limits. **Migration impact.** None. **Status.** Proposed — required before any deployment, staging included.

## D24 · Product scope and release plan · 2026-12-04

**Problem.** Phase 1 classified every capability from the design brief. The owner had to fix the MVP boundary and the order of later work.

**Choice.** Gate decisions G1–G8 in the [product scope](product/scope.md#decisions-needed-at-the-phase-1-gate), accepted as recommended: G1 MVP is CAP-001–CAP-023 unchanged; G2 CSV import is the first Post-MVP item; G3 workspace export and deletion are release-gating before real customers unless legal review of the jurisdiction says otherwise, and are not needed for a demo; G4 no operator console in the MVP; G5 Post-MVP waves W1–W4 in dependency order, with billing before W2 if Folio is sold commercially; G6 the outside-boundary list; G7 lightweight invoices and provider-hosted payments later, never accounting; G8 email sync before messaging apps unless D20 prioritizes travel or education segments.

**Consequences.** Requirements and the roadmap link to the scope document instead of keeping their own lists. G3 adds workspace erasure to the domain model (D25, proposed).

**Status.** Accepted by the owner 2026-12-04.

## Baseline decision records D01–D12 (written 2026-12-04)

These record decisions the project has followed since the start. Writing them down changes nothing; each stays **Proposed** until the owner accepts, changes or rejects it.

## D01 · Shared-schema modular monolith

**Problem.** Many small businesses must share one affordable system without seeing each other's data.

**Alternatives.** Separate database per workspace; separate schema per workspace; microservices per business capability.

**Choice.** One application and one PostgreSQL database. Workspaces share tables; every tenant row carries `workspace_id`, links include it, and row-level security enforces it (see also D14).

**Trade-offs.** Lowest cost and simplest operations. Isolation depends on correct RLS, composite foreign keys and tests. One workspace cannot be restored or moved on its own, which matters for erasure (D25) and future data residency (CAP-125).

**Consequences.** Transaction-local tenant context; restricted app role without BYPASSRLS; cross-tenant tests on every feature. **Affected modules.** All. **Migration impact.** Changing the tenancy model later would touch every table. **Status.** Accepted by the owner 2026-12-05 (D44).

## D02 · Fixed roles and membership ownership

**Problem.** Small teams need simple, predictable permissions.

**Alternatives.** Custom roles and permission sets; per-record sharing; ownership by user rather than membership.

**Choice.** Four fixed roles (Owner, Admin, Manager, Rep) with team-based manager scope. Records are owned by a membership, so ownership survives when a member is deactivated and is scoped to one workspace.

**Trade-offs.** Easy to understand and test. No custom roles or sharing until CAP-042 (D21).

**Affected modules.** TEN and every record-owning module. **Migration impact.** Custom roles later are additive if visibility stays in one Tenancy policy function (domain model §4). **Status.** Accepted by the owner 2026-12-05 (D44).

## D03 · Unique active contact email; one currency per workspace

**Problem.** Duplicate contacts and mixed currencies make records and reports unreliable.

**Alternatives.** Duplicate emails allowed with warnings; several currencies with exchange rates.

**Choice.** An active contact's normalized email is unique in its workspace. Each workspace has one currency, fixed after its first deal.

**Trade-offs.** Two people sharing an address (such as `info@`) cannot both be contacts with that email. Multi-currency is Advanced (CAP-124).

**Consequences.** Partial unique index; currency lock (D27). **Affected modules.** CUS, TEN, SAL, ANL. **Status.** Accepted by the owner 2026-12-05 (D52).

## D04 · Same-origin cookie sessions with rotating opaque refresh tokens

**Problem.** Browser sessions must resist token theft and script access.

**Alternatives.** Tokens in localStorage; long-lived JWTs; bearer tokens across origins.

**Choice.** HttpOnly cookies on the same origin, a 15-minute access token, and a 30-day rotating, opaque, hashed refresh token. Reusing an old refresh token revokes its whole family. CSRF token plus Origin check on unsafe requests.

**Trade-offs.** Needs CSRF protection and serialized refresh. Not suited to third-party API clients, which will need API keys (CAP-062).

**Affected modules.** IDN, web client. **Migration impact.** None; implemented in M02. **Status.** Proposed (implemented).

## D05 · Current-state reports; explicit stage probabilities

**Problem.** Reports need one definition the owner can trust.

**Alternatives.** Immutable period snapshots; probabilities learned from historical conversion.

**Choice.** Reports reflect deals as they are now. Each open stage has a set win probability. Definitions are in [requirements](requirements.md#report-definitions).

**Trade-offs.** Reopening a deal changes past period totals.

**Affected modules.** SAL, ANL. **Status.** Proposed — confirm before M08.

## D06 · Onboarding task created once per deal

**Problem.** A won deal needs a reliable hand-off without a workflow builder.

**Alternatives.** A task on every win; configurable automation (CAP-071, Post-MVP).

**Choice.** One fixed onboarding task the first time a deal is won, never again for that deal.

**Trade-offs.** Re-winning creates nothing. Assignee, title and due date are not yet specified ([event catalog](architecture/event-catalog.md#evt-salesdeal-wonv1)).

**Affected modules.** SAL (event), ENG (task). **Status.** Accepted under the standing approval (D84) 2026-12-12, listed for the owner's final review.

## D07 · PostgreSQL outbox plus BullMQ, with reconciliation

**Problem.** Background work (reminders, email) must survive crashes and never block the user.

**Alternatives.** Enqueue to Redis directly after commit (lost on a crash between the two); a PostgreSQL-only job queue; an external message broker.

**Choice.** Events are saved in the source transaction; a relay publishes them to BullMQ on Redis; reconciliation recovers stuck rows; consumers deduplicate.

**Trade-offs.** Two stores to run and monitor. External effects such as email are at least once, not exactly once. A PostgreSQL-only queue would remove Redis from the job path; that was not chosen, and is worth revisiting only if Redis's operating cost becomes a problem.

**Affected modules.** PLT, ENG, TEN, IDN. **Status.** Accepted under the standing approval (D84) 2026-12-12, listed for the owner's final review.

## D08 · Single server, no high availability

**Problem.** The MVP must be cheap to host and simple to operate.

**Alternatives.** Managed platform services; managed database; a highly available cluster.

**Choice.** One server running all components, with encrypted off-site backups (RPO 24 h, RTO 2 h).

**Trade-offs.** A single point of failure. The provider, domain and budget are not chosen.

**Affected modules.** Operations. **Status.** Proposed — blocked on provider choice.

## D09 · "Folio" provisional brand and restrained UI

**Choice.** Provisional name and a calm, original visual style ([ui-design](ui-design.md)). Name and tokens can change without code restructuring.

**Status.** Proposed.

## D10 · One chore per agent turn with a human review gate

**Choice.** Every change is one numbered chore, verified and reviewed before the next ([AGENTS.md](../AGENTS.md)). Slower, but each step is understood and tested. The design program follows the same gate per phase.

**Status.** Proposed — in daily use.

## D11 · Local mail catcher until M07, then durable email

**Choice.** Mailpit receives all email locally. Production registration and recovery return 503 until real delivery exists (M07). There is no production release before M07.

**Trade-offs.** Delivery reliability is untested until M07. **Status.** Proposed (local part implemented); provider blocked with D08.

## D12 · API defaults and field limits fixed in contracts

**Choice.** Default limits live in [validation standards](validation-standards.md); exact limits per field are fixed in each operation's YAML before it is implemented.

**Status.** Proposed.

## D25 · Workspace erasure is the only hard delete · 2026-12-04

**Problem.** D24 (G3) makes workspace export and deletion release-gating before real customers. Elsewhere, Folio never hard-deletes.

**Alternatives.** Soft-delete the workspace only (fails the purpose of erasure); per-workspace encryption keys destroyed on erasure (crypto-shredding), which also covers backups but adds key management (Advanced).

**Choice (recommended).** An Owner can request erasure of the whole workspace. Tenancy orchestrates it; each owning module purges its own rows through a purge capability. An erasure ledger (workspace ID and time, no personal data) lives outside tenant data and is re-applied after any backup restore. Backups age out after 30 days, which customer-facing terms must state.

**Open.** Confirmation steps, waiting period, export before erasure, and who besides the Owner may request it. These depend on the jurisdiction question.

**Affected modules.** All. **Migration impact.** Each owning module needs a purge capability; MOD-TEN needs workspace lifecycle states. **Status.** Accepted by the owner 2026-12-04. The open items above still depend on the jurisdiction answer.

## D26 · Secret-bearing emails mint the secret at send time · 2026-12-04

**Problem.** Invitation, verification and reset emails carry a secret link. The outbox stores event payloads in the database and queues, so a secret placed there would be stored in plain text.

**Alternatives.** Encrypt the secret inside the payload; send directly after commit (lost if the process dies, today's approach under D11).

**Choice (recommended).** The event carries only the record ID. The owning module's delivery handler creates the secret when it sends, stores its hash and sends the link. A later send invalidates earlier links for the same purpose.

**Trade-offs.** If a send succeeds but its commit fails, a retry sends a second email and the first link stops working.

**Affected modules.** TEN (from M03), IDN (at M07). **Migration impact.** None for schema; Identity's delivery path changes at M07. **Status.** Accepted by the owner 2026-12-04.

## D27 · MVP dependency order and loop resolutions · 2026-12-04

**Problem.** The documented responsibilities imply two dependency loops: Tenancy ↔ Audit and Tenancy ↔ Sales ([module registry](architecture/module-registry.md#loops-found-and-how-they-are-broken-d27-proposed)).

**Choice (recommended).** (1) A request pipeline runs authenticate → active membership → role permission before every controller and passes a verified actor context; modules receive it rather than calling Tenancy for coarse checks. Audit therefore depends on no module. (2) Tenancy stores `currency_locked_at` on the workspace; Sales sets it through `lockCurrency` in the first deal's transaction. (3) The layer order Platform → Identity, Audit → Tenancy → Customers → Sales → Leads → Engagement → Analytics is enforced by `pnpm architecture:check`.

**Trade-offs.** Every controller must go through the pipeline, which the architecture gate should check. One additional workspace column.

**Affected modules.** All MVP modules. **Migration impact.** Additive column in M03-C01. **Status.** Accepted by the owner 2026-12-04.

## D28 · Emit an event only when a consumer is approved · 2026-12-04

**Choice.** A module emits a domain event only when a consumer is approved. Candidate names are kept in the [event catalog](architecture/event-catalog.md#3-candidate-events-not-emitted-in-the-mvp) so later work stays consistent.

**Trade-offs.** A later consumer needs a small producer change. Avoids unused events that still need versioning and tests.

**Status.** Accepted by the owner 2026-12-04.

## D29 · Workflow decisions W1–W11 · 2026-12-04

**Problem.** Writing the 17 workflows exposed eleven questions the requirements did not answer, five of them on M03's critical path.

**Choice.** Gate decisions W1–W11 in the [workflows index](workflows/README.md#decisions-needed-at-the-phase-3-gate), accepted as recommended. In short: W1 no server-seeded pipeline, an editable template instead; W2 ISO 4217 currencies with two minor units only; W3 required idempotency key on workspace creation (idempotency infrastructure moves from M05 to M03), a per-user creation rate limit and a cap on owned workspaces; W4 invitations never grant Owner, require a matching verified email, one pending per address, and can be revoked; W5 re-invites reactivate the original membership; W6 team managers must hold the Manager role; W7 deactivated members stay in teams, reminders to them are cancelled, bulk reassignment is Post-MVP (CAP-043); W8 duplicate hints cover leads, and the email-existence disclosure from D03 is accepted; W9 converted records are owned by the lead owner, with the proposed field mapping; W10 Owner-only erasure with re-authentication, a cancellable waiting period and ordered module purges; W11 the timeline composition table.

**Still to set.** The cap on workspaces per user (W3) and the erasure waiting period (W10).

**Consequences.** M03 scope grows (idempotency, currency lock, invitation revocation). A chore for workspace erasure is required before real customers (Phase 7). **Affected modules.** TEN, LEA, CUS, SAL, ENG, PLT. **Status.** Accepted by the owner 2026-12-04.

## D30 · Identity and Tenancy specifications approved · 2026-12-04

**Choice.** The [Identity](modules/identity/specification.md) and [Tenancy](modules/tenancy/specification.md) specifications are approved as proposed. This settles: Owner and Admin edit workspace name and timezone, and currency until the first deal (REQ-TEN-003); only Owner and Admin see member emails (REQ-TEN-011); deleting a team removes only its member links (BR-TEN-019); an Admin cannot change or deactivate another Admin; the proposed web routes; initial rate limits of 5 workspace creations per hour per user, 50 invitations per hour per workspace, 20 previews or accepts per 15 minutes per user and 5 erasure requests per hour per user.

**Not settled by this approval.** Identity gaps I-1 (registration reveals registered addresses) and I-2 (no compromised-password check), both due before production; the per-user cap on owned workspaces (W3). Tenancy stays **Blocked** until the remaining items in its readiness checklist are done.

**Status.** Accepted by the owner 2026-12-04.

## D31 · Pre-membership access through context-keyed RLS policies · 2026-12-04

**Problem.** Three operations happen before or across memberships: creating a workspace, listing one's own workspaces, and looking up an invitation by its secret. The [architecture](architecture.md#tenant-isolation-in-the-database) calls for "narrowly scoped privileged operations" for them, which means a role or function that can bypass row-level security.

**Alternatives.** `SECURITY DEFINER` functions owned by the table owner; a separate login role with `BYPASSRLS`; **policies keyed on transaction-local settings**.

**Choice (recommended).** Policies keyed on `app.user_id` (own memberships, own workspaces, own idempotency keys) and `app.invitation_token_hash` (the single matching invitation). Workspace creation needs neither: the service generates the ID and sets `app.workspace_id` to it before inserting. Details in the [Platform specification §2](modules/platform/specification.md#2-context-and-bootstrap-access-req-plt-002-006).

**Trade-offs.** No code path anywhere can bypass RLS, which removes the riskiest kind of exception. In exchange, three policies need their own tests (AC-PLT-005, AC-PLT-006), and the unit of work must set these settings only from verified sources.

**Consequences.** Tenancy specification section F's "separate DB functions or role" becomes "context-keyed policies". The architecture's bootstrap paragraph is updated on acceptance. **Affected modules.** PLT, TEN, IDN (supplies the user ID). **Migration impact.** Policies added in M03-C01, M03-C02 and M03-C04. **Status.** Accepted by the owner 2026-12-04.

## D32 · Audit, Platform, threat model and Tenancy additions approved · 2026-12-04

**Choice.** The [Audit](modules/audit/specification.md) specification and [Platform](modules/platform/specification.md) sections 1–6 are approved, including what they settled: audit list filters, audit value rules and limits, unit-of-work retries (at most 3), 24-hour idempotency retention, and request IDs shown in error states. The [threat model](architecture/threat-model.md) is accepted for M03. Its proposals are applied to the approved Tenancy specification: AC-TEN-050 (CSRF on every unsafe operation), AC-TEN-051 (names render as text) and BR-TEN-024 (50 invitations per hour per inviting user across workspaces). D31 is accepted, and the architecture, domain model and Tenancy section F now describe context-keyed policies.

**Not settled.** Platform sections 7–10 (outbox, email delivery, purge jobs, erasure runner) need approval before their milestones.

**Status.** Accepted by the owner 2026-12-04.

## D33 · Customers and Leads approved; phone region; phone library; self-claim correction · 2026-12-04

**Choice.** The [Customers](modules/customers/specification.md) and [Leads](modules/leads/specification.md) specifications are approved as proposed, including what they settled: industry as free text; at least a first or last name for contacts; at least one identifying field for leads; the fixed lead-source list; New may skip to Qualified, with one step back for corrections; free-text disqualification reasons up to 500 code points; restore rights equal archive rights; 60 duplicate-hint calls per minute per member.

**Amendment TA-1.** Workspaces get an optional `default_phone_region` (ISO 3166-1 alpha-2), applied to the [Tenancy specification](modules/tenancy/specification.md) with AC-TEN-052.

**Dependency.** `libphonenumber-js` is approved as a production dependency for the web app and the API, to be added and pinned in M04-C02 with the usual compatibility and audit checks.

**Correction.** The owner confirms the corrected rule in the [domain model](architecture/domain-model.md#4-ownership-and-visibility): nobody, including Owners and Admins, assigns an unassigned record to themselves.

**Not settled.** The M04 threat section (draft) was not part of this approval and stays on both modules' readiness lists.

**Status.** Accepted by the owner 2026-12-04.

## D34 · Sales specification and M04–M05 threats approved · 2026-12-04

**Choice.** The [Sales](modules/sales/specification.md) specification is approved as proposed, including what it settled: at most 20 pipelines and 30 stages each; deals created only in Open stages; amount required (zero allowed); closing amount defaults to the amount; loss reasons free text up to 500 code points; up to 50 contacts per deal with optional free-text labels; in-stage reorders not audited; archived deals excluded from the board, lists and reports; the editable stage template; Won and Lost board columns limited to the last 30 days. The [threat model](architecture/threat-model.md) sections 3a (M04) and 3b (M05) are accepted.

**Not settled.** Platform §7 (outbox) must be approved before M05-C04.

**Status.** Accepted by the owner 2026-12-04.

## D35 · Platform background work, Engagement, TA-2 and M06–M07 threats approved · 2026-12-04

**Choice.** [Platform](modules/platform/specification.md) sections 7–9 are approved, including the one-second relay interval, 5 retries with 5-second to 5-minute backoff, 5-minute reconciliation, the separate relay role, the daily purge at 03:00 UTC and its retention periods. The [Engagement](modules/engagement/specification.md) specification is approved, including the rules it settled for logging rights, activity editing and archiving, the task assignee policy and visibility, task reopening, reminder limits and email content, the onboarding task's title, assignee and due date, and timeline composition limits. TA-2 adds `contactIdsForCompany` to Customers and `dealIdsFor` to Sales. Threat-model section 3c is accepted, including duplicate emails after a crash as an accepted risk.

**Status.** Accepted by the owner 2026-12-04.

## D36 · Analytics, query compiler and M08 threats approved · 2026-12-04

**Choice.** The [Analytics](modules/analytics/specification.md) specification is approved, including the field registry, the funnel as current open deals per stage, stage-duration visits counted by start date, unsigned scoped cursors, 366-day report periods, archived leads excluded from conversion, and 30 report requests per minute per member. TA-3 adds the query compiler as [Platform §11](modules/platform/specification.md#11-query-compiler-req-plt-014). Customers, Leads and Sales gain `query`, `search` and report aggregate capabilities. Threat-model section 3d is accepted.

**Not settled.** D05 (current-state reports) must be confirmed before M08.

**Status.** Accepted by the owner 2026-12-04.

## D37 · Workspace erasure, TA-4 and Post-MVP charters approved · 2026-12-04

**Choice.** [Platform §10](modules/platform/specification.md#10-workspace-erasure-runner-req-plt-013-pre-customer-chore) is approved, including the erasure ledger's copy outside the database and the mandatory re-application step after any restore. TA-4 adds `erasure_started_at` and the confirmation email to the Tenancy specification. Threat-model section 3e and the [Post-MVP charters](modules/post-mvp-charters.md) are accepted; the charters authorize no implementation (D15). This completes design program Phase 4.

**Not settled.** The erasure waiting period (W10) and the backup location (D08).

**Status.** Accepted by the owner 2026-12-04.

## D38 · Frontend foundation, test widths, UI document merge and early staging · 2026-12-04

**S-1.** New shared UI components are built on shadcn/ui (Radix primitives) with Lucide icons and Tailwind configured from the semantic tokens in `design-system.css`. These production dependencies are approved for the web app; they are added, pinned and checked for compatibility and audit findings in the first M03 chore that builds application-shell components. Existing authentication components move over only when changed.

**S-2.** Screens support widths from 320 px and are tested at 320, 375, 768, 1024 and 1440 px.

**S-3.** [ui-ux.md](ui-ux.md) is the single frontend standard. The rules from [ui-design.md](ui-design.md) were moved into it without change of meaning; Post-MVP mentions are marked as such. ui-design.md keeps the owner summary and screen map.

**Early staging.** A staging environment receives the M03 skeleton as soon as hosting is chosen (D08), instead of first appearing at M10-C02. The roadmap is revised in Phase 7.

**Status.** Accepted by the owner 2026-12-04.

## D39 · Observability, deployment and standards index approved · 2026-12-04

**Choice.** The [observability standard](standards/observability.md), the [deployment and operations document](architecture/deployment.md) and the [standards index](standards/README.md) are approved, including their starting values: 14-day log retention, an internal-only metrics port, 10 % trace sampling plus errors, the alert thresholds, and monthly restore drills. Provider-specific parts stay blocked on D08 and D11. This completes design program Phase 5.

**Status.** Accepted by the owner 2026-12-04.

## D40 · Phase 6 consistency corrections · 2026-12-04

**Choice.** All 24 findings of the [design validation report](archive/design-validation-report.md) are corrected as proposed: Leads offers `assertVisible`; Identity offers `purgeExpired`; Tenancy offers `workspaceSettings` and a delivery-only `deliveryAddress`, holds the single role-to-permission table, lists workspaces awaiting erasure to their Owners, and sends the erasure-completion email so Platform never calls Identity; `INVALID_TRANSITION` is 409 everywhere; completing a task logs no activity; unused `taskCountsFor` is removed; new criteria AC-TEN-053–057, AC-LEA-033, AC-ENG-037, AC-SAL-041; module specifications section F and G are the single sources for columns and routes; answered open items now point to their answers. No business rule changed.

**Status.** Accepted by the owner 2026-12-04.

## D41 · Phase 7 implementation plan · 2026-12-05

**Context.** The roadmap and chore prompts predated the module specifications. Specifications approved in Phase 4 and the Phase 6 corrections moved idempotency into M03 (W3), required early staging (D38) and specified workspace erasure (Platform §10, REQ-TEN-015) without giving it a chore.

**Choice.** Adopt the revised [roadmap](implementation-plan.md), [chore prompts](implementation-plan.md), [traceability matrix](planning/traceability-matrix.md) and [Post-MVP roadmap](product/scope.md#post-mvp-roadmap): idempotency, rate limiter, request pipeline and bootstrap policies in M03; staging skeleton as M03-C05 (blocked on D08); daily purges as M07-C05; new M11 Customer readiness (erasure, and export only if legal review requires it) before real customers. Each acceptance criterion is owned by the first chore in which everything it tests exists. Also: R01 traces to OBJ-05; TC-ANL-006 (EXPLAIN plans) runs in M08-C04 and again in M09-C04; REQ-IDN-005 and REQ-IDN-006 are accepted without written criteria, which are added only if the behaviour changes.

**Alternatives.** Keep the original plan and add work as found (rejected: scope hidden from estimates and review); put erasure in M10 (rejected: it waits on legal answers that must not block a demonstrable release).

**Consequences.** 45 chores instead of 40; estimate 25–35 focused days instead of 19–29. Real customers require M11 as well as M10.

**Status.** Accepted by the owner 2026-12-05.

## D42 · Phase 8 governance, final validation and design readiness · 2026-12-05

**Context.** Phase 8 closes the design program: governance documents, final agent instructions, and a review from eight perspectives ([validation report part 2](archive/design-validation-report.md#part-2-reviewer-perspectives-design-program-phase-8), V-25 to V-38).

**Choice.**
- Adopt [change management](governance/change-management.md), [session handoff](governance/session-handoff.md) and the [readiness checklist](governance/readiness-checklist.md), and the updated AGENTS.md and CLAUDE.md.
- Confirm the eight perspectives used (product owner, end user, architect, security, data, QA, operations, implementing agent).
- Package E: D23 is a prerequisite of staging (M03-C05) and production (M10); production is the deployed MVP with fictional data from M10, real customers only after M11; Identity I-1 and I-2 are decided before the production deploy. Bookkeeping corrections V-27 to V-30, V-35, V-36; V-32 accepted (M02 tests gain `TC-IDN-*` IDs when next edited).
- Package F: CSRF criteria AC-CUS-031, AC-LEA-034, AC-SAL-042, AC-ENG-038, AC-ANL-035. Each is owned by its module's last chore that adds an unsafe operation (M04-C02, M05-C03, M05-C05, M06-C04, M08-C02), following the D41 ownership rule rather than the first chore as V-38 proposed; earlier chores test their own operations.
- V-31: add a dependency-free documentation check script and package command as a separate tooling change.
- Design readiness accepted.

**Alternatives.** Leave governance in AGENTS.md fragments (rejected: no conflict rule, no handoff); assign CSRF criteria to each module's first chore (rejected: breaks D41's ownership rule).

**Consequences.** 293 acceptance criteria. Implementation waits only on owner decisions, in the order of [readiness §4](governance/readiness-checklist.md#4-owner-decisions-in-the-order-they-block). The design program is complete; later design changes follow change management.

**Status.** Accepted by the owner 2026-12-05.

## D43 · Post-design consistency corrections (package G) and identifier legend · 2026-12-05

**Context.** An architecture review after D42 found ten statements in approved or living documents that contradict each other or describe a finished phase as pending, and found that about a third of the identifier families cited in specifications (W, V, TA, TM, I, G, threat-model P) have no definition in the [identifier scheme](planning/design-program.md#identifier-scheme-d18). Two families collide: `P-nn` is a persona while `P-1` to `P-3` are threat-model proposals, and `W1`–`W11` are workflow decisions while `Post-MVP W1`–`W4` are release waves. `pnpm docs:check` passes because it checks links and traceability, not meaning. The full proposal, with every edit, is the [review-log entry of 2026-12-05](review-log.md#2026-12-05--package-g-consistency-corrections-and-identifier-legend--review).

**Choice.**
- Package G, corrections only (change management §3 "Correction"): G-01 to G-10 as listed in the review-log entry. No requirement, rule, permission, contract, schema, criterion, chore or test changes.
- Identifier legend: the [glossary](product/glossary.md) gains an "Identifiers" section defining every ID family, where it is defined and who owns it. The D18 table in the design program stays as the historical record and links to the glossary.
- Collisions are resolved by a written qualifier, not renumbering, because D18 forbids renumbering and decisions.md is append-only: threat-model proposals are always cited as "threat-model P-n"; release waves always as "Post-MVP Wn". Bare `P-nn` (two digits) is a persona; bare `Wn` is a workflow decision.

**Alternatives.** Renumber threat-model proposals to `TMP-n` and waves to `PW-n` (rejected: breaks D18 and leaves the old IDs in accepted decision records); fix only the status documents (rejected: leaves stale text in the Tenancy specification and an undefined vocabulary for new engineers); extend `docs:check` to catch status drift (deferred: separate tooling change if the owner wants it).

**Consequences.** Status agrees across progress.md, README and the roadmap; the Tenancy specification names M11 instead of "Phase 7"; a reader can decode every ID from one table. G-05 edits the "Decisions needing the owner" table at the top of this file, which is a living view, not a decision record; it needs explicit owner approval because this file is otherwise append-only.

**Status.** Accepted by the owner 2026-12-05, including G-05 and G-07 as proposed. Applied the same day.

## D44 · Owner accepts D01, D02, D14 and D22; M02-C04 approved · 2026-12-05

**Context.** The readiness checklist (§4 items 1 and 2) listed M02-C04 approval and acceptance of D01, D02, D14 and D22 as the first owner decisions blocking M03-C01. The owner answered yes to both on 2026-12-05.

**Choice.**
- M02-C04 (forgot and reset password) approved; M02 Authentication is closed.
- D01 (shared-schema modular monolith with RLS), D02 (fixed roles and membership ownership), D14 (bounded contexts inside one modular monolith) and D22 (one pool and transaction runner per process) accepted as written, without changes.

**Alternatives.** Change or reject any of the four (not chosen).

**Consequences.** Tenancy, Audit, Platform, Customers and Leads readiness boxes for these decisions are checked. M03-C01 still waits on the owned-workspace cap (W3, BR-TEN-022), which remains `[OPEN]` until the owner sets a value. No requirement, rule, contract, schema, criterion, chore or test changes.

**Status.** Accepted by the owner 2026-12-05.

## D45 · Per-user cap on owned workspaces (W3) · 2026-12-05

**Context.** W3 (D29) protects workspace creation with a required `Idempotency-Key`, a per-user creation rate limit and a cap on the workspaces one user can own, with the value left to the owner. BR-TEN-022 carried it as `[OPEN]` and it was the last unchecked box in Tenancy section N.

**Choice.** A user may hold an Owner membership in at most **10** workspaces. Memberships with other roles do not count. Creating a workspace beyond the cap is refused (WF-01 failure row "Creation limit reached": 403 for the hard cap).

**Alternatives.** 3 (too tight for agencies with a workspace per client), 25 (abuse protection would rest mostly on the rate limit), no cap (TM-12 and AC-TEN-006 rely on a cap).

**Consequences.** BR-TEN-022 states the value; Tenancy is Ready and M03-C01 can start. Changing the value later needs no schema migration.

**Status.** Accepted by the owner 2026-12-05.

## D46 · Tenancy audit actions; Identity gaps I-4 and I-5 closed · 2026-12-05

**Context.** BR-AUD-002 requires each writing module to declare its audited actions and change-set fields; the Tenancy specification did not. M03-C03 proposed them in its review. M03-C02 moved Identity onto the Platform pool and limiter, which resolves Identity gaps I-4 (Retry-After states the full window) and I-5 (one pool per provider).

**Choice.** Add BR-TEN-025 to the Tenancy specification: `workspace.created` {name, currency, timezone, defaultPhoneRegion}; `workspace.updated` {each changed settings field, old and new}; `membership.role-changed` {role, old and new}; `membership.deactivated` {status, old and new}; no entry when nothing changes. Mark I-4 and I-5 fixed in the Identity specification. Also accepted with M03-C03: `updateMembership` takes one change per request; 409 `MEMBERSHIP_DEACTIVATED` for a role change on a deactivated member; last-Owner protection checked before role authorization.

**Alternatives.** Leave the actions only in code (rejected: BR-AUD-002 makes the specification the owner of the allowlist).

**Consequences.** M03-C04 declares its team and invitation actions in the same rule. No schema, contract or test change.

**Status.** Accepted by the owner 2026-12-05.

## D47 · Team and invitation audit actions, and M03-C04 behaviour choices · 2026-12-05

**Context.** BR-TEN-025 (D46) says the team and invitation actions are declared with M03-C04. WF-02 already names `invitation.issued`, `invitation.resent`, `invitation.revoked` and `invitation.accepted`; team actions are named nowhere. M03-C04 also met three points the specification does not settle.

**Proposal.**
1. Add to BR-TEN-025, with these change-set allowlists (no entry when nothing changes):
   - `invitation.issued` {email, role, replaced (true when it replaced a Pending invitation for the same address)}
   - `invitation.resent` {expiresAt, old and new}
   - `invitation.revoked` {status, old and new}
   - `invitation.accepted` {status old and new, membershipId, role, reactivated, managerFlagsCleared (team IDs, only when a reactivated member's flags were cleared)}; the actor is the new or reactivated membership
   - `team.created` {name}; `team.renamed` {name, old and new}; `team.deleted` {name}
   - `team.member-added` {membershipId, isManager}; `team.manager-changed` {membershipId, isManager old and new}; `team.member-removed` {membershipId, isManager}
   - `membership.role-changed` gains `managerFlagsCleared` (team IDs) when a Manager leaves the role (BR-TEN-017)
2. Resending an invitation for the Admin role needs the Owner role, because it is inviting as Admin (derived from BR-TEN-014). Revoking it stays open to Owner and Admin.
3. A repeated accept after success returns 400 `INVITATION_INVALID` (AC-TEN-033). WF-02's retry row ("returns the existing membership") contradicts it; if accepted, that row is corrected to match.
4. Reactivating a Deactivated member with a role other than Manager clears the team-manager flags kept through deactivation (BR-TEN-017 with BR-TEN-018).

**Alternatives.** One generic `team.updated` action (rejected: change sets would mix fields); allowing Admins to resend Admin invitations (rejected: lets an Admin prolong an Owner's Admin invitation indefinitely).

**Consequences.** Implemented as proposed in M03-C04 and covered by its tests; rejecting any item changes code and tests. On acceptance, BR-TEN-025 is extended and WF-02's retry row corrected.

**Status.** Accepted by the owner 2026-12-05. Applied the same day: BR-TEN-014, BR-TEN-017 and BR-TEN-025 in the Tenancy specification, and WF-02's retry and concurrent-accept rows.

## D48 · Hosting on Azure (D08) and trusted proxies (D23) accepted · 2026-12-05

**Context.** M03-C05 (staging) was blocked on D08 (provider, domain, budget) and D23 (trusted proxies).

**Decision (owner, 2026-12-05).**
- D08: the single server is an Azure virtual machine, size `Standard_B2ats_v2` (2 vCPU, 1 GiB), in the Southeast Asia region (Singapore). Staging is served at `staging-f.jocode.live` (the owner points its DNS A record at the VM). Hosting is paid from the owner's free Azure credits; no monthly cap was set.
- Smoke-test sign-in on staging: an operator command, run over SSH on the server, creates one verified smoke-test account from a root-only environment file. Sign-up email stays disabled in production-mode environments until the email provider (D11, M07).
- D23: accepted as written. The API derives the client address from forwarding headers only when the immediate peer is in `TRUSTED_PROXIES`; production refuses an empty list.

**Still open, recorded as `[OPEN]` in the deployment document.**
- Memory risk: 1 GiB for PostgreSQL, Redis, API, web and Caddy. Mitigations in M03-C05: images built off the server, a 2 GiB swap file, container memory limits, Node heap limits, a small PostgreSQL configuration. The fallback is a larger size such as `Standard_B2s` (4 GiB).
- Off-site backup storage. Proposed: Azure Blob Storage in a different region from the VM; needed by M10.
- Alert channel; needed by M09-C02.
- What happens when the credits end, and the budget after that.
- The jurisdiction question (W10) is unaffected; data residency in Singapore is noted for the legal review.

**Consequences.** M03-C05 can build the images, Caddy, migration job, trusted-proxy handling, the smoke-account command and smoke tests now. The deploy itself waits for a provisioned VM, the DNS record and the owner's approval of each deploy (deployment §4, AGENTS.md). Identity gap I-3 and review finding SEC-01 are fixed by the D23 implementation in M03-C05.

**Status.** Accepted by the owner 2026-12-05.

## D49 · M03-C05 accepted on the local staging rehearsal · 2026-12-05

**Context.** M03-C05's acceptance criterion is "Smoke tests pass on staging" (prompt.md). The chore built and rehearsed the staging stack locally; deploying needs an Azure VM, a DNS record and the owner's approval. The owner decided not to deploy to a server now.

**Decision (owner).** M03-C05 is accepted on the local rehearsal: `infrastructure/staging/rehearse-local.sh` runs the same images, Compose file and Caddyfile with HTTPS at `https://localhost:8443`, and the smoke tests pass there. The first Azure deploy, following the M03-C05 runbook, happens when the owner chooses and at the latest before M10 (production).

**Consequences.** M03 is complete. Not yet proven on a real host: the public certificate for `staging-f.jocode.live`, the network rules, the 1 GiB VM under load, and `deploy.sh` and `provision-azure.sh`, which have only been syntax-checked. These are verified at the first deploy and recorded in the review log then.

**Status.** Accepted by the owner 2026-12-05.

## D50 · A stage blocks archiving only while it holds open deals · 2026-12-05

**Context.** BR-SAL-007 says a stage "holding deals" cannot be archived, and AC-SAL-006 tests it with "one non-archived deal", which includes closed deals. A closed deal cannot change stage without being reopened first (BR-SAL-005, AC-SAL-026). So a Won or Lost stage that has ever been used can only be archived after every deal in it is reopened, which rewrites close history and revenue, or archived, which removes it from every report (BR-SAL-020). A business renaming its process ("Closed Won" → "Contract Signed" in a new stage) could never retire the old stage cleanly. Found while checking the owner's stated pipeline rules against the Sales specification on 2026-12-05.

**Proposal.** Classified as a behaviour change (change management §3).
1. A stage can be archived when it holds no **open**, non-archived deal (category Open, or any deal not closed). Closed deals (Won or Lost) and archived deals keep their `stage_id`; nothing is moved or rewritten.
2. BR-SAL-001 still applies: the last active stage of a category cannot be archived (`LAST_STAGE_OF_CATEGORY`, unchanged).
3. An archived stage takes no new deals: create, move and reopen accept only active stages (create and reopen already require Open stages).
4. Reports count closed deals by the stage **category**, which never changes (BR-SAL-010), so archiving a Won stage does not change revenue figures.
5. Wherever a closed deal names its stage (detail, list, history), an archived stage shows its name with an "Archived" marker.
6. The error for an Open stage that still holds open deals stays 409 `STAGE_HAS_DEALS`. The UI says "Move its open deals to another stage first". There is no bulk move in the MVP (CAP-043 is Post-MVP).

**Alternatives.**
- Keep the current rule. Rejected: retiring a used Won or Lost stage requires reopening or archiving its deals, which distorts history and reports.
- Move closed deals to another stage of the same category automatically. Rejected: it rewrites recorded history and bypasses BR-SAL-005.
- Allow deleting stages. Rejected: stages are referenced by deal history (BR-SAL-006) and are only ever archived.

**Impact if accepted (traceability matrix).**
- Domain model BR-SAL-007: "a stage holding open, non-archived deals". The global invariant is owned there, so it changes first.
- Sales specification: §E note on archived stages and display; §G `archiveStage` description (errors unchanged); §J stage settings and the closed-deal display.
- Sales criteria: AC-SAL-006 reworded to "one open, non-archived deal"; a new criterion: given a Won stage holding only closed deals and another active Won stage, archiving succeeds, the deals keep their stage, and Won totals are unchanged.
- Chores: M05-C01 (stage management) and M05-C04 (reopen into active stages only). Tests TC-SAL-001 and TC-SAL-003.
- Analytics: confirm that won and lost metrics group by category, and decide how a per-stage breakdown shows archived stages. **[OPEN]**: hide them, or list them as "(archived)".

**Not decided here.** Whether the `STAGE_HAS_DEALS` response includes the number of open deals. Only Owner and Admin manage pipelines and they see every deal, so it would reveal nothing, but it is an API change. **[OPEN]**

**Status.** Accepted by the owner 2026-12-05. Applied the same day: requirements R07; domain model BR-SAL-007; Sales specification BR-SAL-023, `archiveStage` and §J; Sales criteria AC-SAL-006 (amended), AC-SAL-043 (M05-C01) and AC-SAL-044 (M05-C04); prompt.md; traceability matrix; an `[OPEN]` note in the Analytics specification. Still open, recorded in the owning documents: the open-deal count in `STAGE_HAS_DEALS` and closed columns for archived stages (Sales §J), per-stage reports (Analytics §E), and the error code for an archived target stage (Sales YAML, M05).

## D51 · Configurable lead statuses inside fixed categories (Post-MVP) · 2026-12-05

**Context.** The owner asked whether fixed lead statuses are good design, because businesses use more and different steps (2026-12-05). The approved Leads specification fixes the statuses: New → Contacted → Qualified → Converted, or Disqualified (BR-LEA-013, D33). Scope lists no capability for configurable lead statuses. Deal stages already follow the pattern of workspace-named stages inside fixed Open, Won and Lost categories (BR-SAL-010), so revenue calculations survive renames.

**Proposal.** Classified as a scope change: a new Post-MVP capability, entered in [scope](product/scope.md) first. The MVP is unchanged.
1. **Fixed system categories** that carry every rule: `OPEN`, `QUALIFIED`, `CONVERTED`, `DISQUALIFIED`.
2. **Workspace statuses.** Owner and Admin add, rename, reorder, archive and restore statuses inside `OPEN` and `QUALIFIED`. `CONVERTED` and `DISQUALIFIED` each have exactly one status, which can be renamed but not removed. Each workspace has at least one active status in `OPEN` and one in `QUALIFIED`. A status holding open leads cannot be archived (as D50).
3. **Rules stay on categories.** Conversion only from a `QUALIFIED` status (BR-LEA-017). Disqualifying needs a reason (BR-LEA-014). `CONVERTED` and `DISQUALIFIED` are final (BR-LEA-015). Reports and the lead-conversion cohort count by category.
4. **Migration.** New and Contacted become the first two `OPEN` statuses; Qualified, Converted and Disqualified map to their categories. Existing leads keep their meaning.

**Open questions for the owner (not decided here).**
- **[OPEN]** Moves between custom statuses: free movement inside and between `OPEN` and `QUALIFIED` (like deal stages), or ordered steps with single steps back (like BR-LEA-013 today)?
- **[OPEN]** Limits on the number of statuses per workspace (deal stages use 30 per pipeline, BR-SAL-012).
- **[OPEN]** Release wave: W1 (fit the product to the business), W3 (acquisition), or with CAP-101 lifecycle stages.
- **[OPEN]** Capability ID: assigned when scope accepts it.

**Alternatives.**
- Keep fixed statuses permanently. Simplest, but businesses with their own lead process have only deal stages to model it.
- Free-form statuses with no categories. Rejected: conversion, finality, disqualification reasons and reports would lose their meaning.
- Only rename the fixed statuses. Cheaper, but it doesn't add steps, which was the owner's concern.

**Impact if accepted.** Scope (new CAP and wave); glossary "Lead status"; domain model lead lifecycle and BR-LEA-001; Leads specification §E (BR-LEA-013 becomes category rules), §F (a `lead_statuses` table and `status_id`, plus a migration), §G (status settings operations, `transitionLead` targets), §J (settings page, data-driven status filter); Leads criteria AC-LEA-008 and AC-LEA-010; Analytics lead `status` filter and `conversionCohort`; a threat-model note on settings permissions. Its own specification work and chores after the MVP (D15).

**MVP preparation with no behaviour change.** The Leads list status filter is built from the status list supplied by the generated API types, not hard-coded labels, and becomes a multi-select when the list is long (metadata-driven design: filters come from server-provided fields). This is a UI choice for M04-C03 and changes no rule.

**Status.** Proposed 2026-12-05. Blocks nothing in the MVP. Not applied to any approved document.

## D52 · Owner accepts D03 · 2026-12-05

**Context.** The readiness checklist (§4 item 5) listed acceptance of D03 (unique active contact email; one currency per workspace) as the owner decision blocking M04. The Customers and Leads specifications listed it as their last open readiness item. The owner accepted it on 2026-12-05.

**Choice.** D03 is accepted as written, without changes:
- An active contact's normalized email is unique within its workspace (BR-CUS-001, BR-CUS-014, BR-CUS-017).
- Each workspace has one currency, locked after its first deal (D27).

**Alternatives.** Allow duplicate contact emails with warnings only, or several currencies with exchange rates (not chosen; multi-currency stays CAP-124).

**Consequences.**
- No requirement, rule, contract, schema, criterion, chore or test changes; the specifications were already written to D03.
- The accepted disclosure W8 stands: creating a contact with an address held by a contact the member cannot see returns 409 `EMAIL_IN_USE` with no details (AC-CUS-008).
- The Customers and Leads readiness boxes for D03 are checked. With M03 complete (D49), both specifications are Ready, so M04 is unblocked.
- Sales still waits on D05 and M04.

**Status.** Accepted by the owner 2026-12-05.

## D53 · M04 wireframes approved with their drawn defaults · 2026-12-05

**Context.** Before coding M04, the M04-C01 to C04 screens were wireframed (https://claude.ai/artifact/1WW4Z7T9cDEKhhNDs951fg, 13 boards on four pages, annotated with REQ and AC IDs). The wireframes raised questions where the documents were silent or disagreed. The owner approved the wireframes and chose "use the defaults drawn".

**Choice.**
1. **Long values in tables wrap, never truncate.** This follows `apps/web/DESIGN.md`. The Customers specification §J said "truncate"; it is corrected.
2. **Archived companies and contacts stay editable** by members with edit rights on them (new BR-CUS-021). Archiving changes where a record appears, not who may edit it.
3. **The phone input (`libphonenumber-js`, approved in D33) arrives in M04-C01** for the company phone. M04-C02 reuses it. Customers §M and prompt.md updated.
4. **Form dialogs** for create and edit are `min(40rem, 100vw - 2rem)`, full page below 768 px (DESIGN.md).
5. **Below 768 px, record lists render as stacked rows** (DESIGN.md).
6. **Record pickers** (company picker and filters) are a hand-built ARIA combobox with server search, so no new dependency. Currency and time zone stay native selects (DESIGN.md open question unchanged).
7. **Lead display name order** is first and last name → company name → email → phone (new BR-LEA-020). The `name` sort uses the same value.
8. UI choices, recorded in §J of Customers and Leads:
   - The edit form has no owner field; ownership changes through Reassign.
   - Duplicate-hint links open in a new tab.
   - A failed hint (429 or network) hides the panel without blocking save.
   - The status chips come from the generated status list.
   - The Convert button appears only with M05-C03.

**Still open, unchanged by this decision.**
- What counts as a company name match for duplicate hints (exact, starts-with, contains). Settle in M04-C04 under REQ-CUS-006.
- Customers use `status=` and Leads use `archived=` for the archived filter (spec §G). Both stay as specified.

**Alternatives.** Truncate long values in tables; freeze archived records; ship company phone as E.164 text until C02; keep 28rem dialogs. Not chosen.

**Consequences.**
- Changed: Customers specification BR-CUS-021, §J and §M; Leads specification BR-LEA-020 and §J; prompt.md M04-C01 and C02 lines; `apps/web/DESIGN.md`.
- No acceptance criterion, test or migration changed.
- The company phone in M04-C01 is validated by BR-CUS-012 and BR-CUS-013 within TC-CUS-001.

**Status.** Accepted by the owner 2026-12-05.

## D54 · A command route may opt in to named query parameters · 2026-12-05

**Context.** In M04-C01, `archiveCompany` follows the approved Customers §G contract: `DELETE /companies/{companyId}?expectedVersion=…`, because a DELETE carries no body. Leads (`archiveLead`) and Sales (`archiveDeal`) specify the same shape. Identity's browser-command check (`assertBrowserCommand`, M02) refused every unsafe request with any query parameter, so archive always returned 400. Changing the check is an auth change, so the owner was asked.

**Choice (owner, option 1 of 3).**
- The Origin and double-submit CSRF checks are unchanged.
- An unsafe workspace route may declare `@AcceptsCommandQuery(...names)`. The pipeline then lets only those names through; any other query parameter is still refused with 400.
- The route validates its query strictly (`archiveCompanyQuery` accepts `expectedVersion` only).
- Today only `archiveCompany` opts in, with `expectedVersion`. Identity's own routes and every Tenancy command accept no query parameters, and a route test asserts this.

**Alternatives.** Send the version in an `If-Match` header, or make archive `POST …/archive` with a JSON body. Both would change the approved contracts of Customers, Leads and Sales; not chosen.

**Consequences.** `archiveLead` and `archiveDeal` use the same opt-in when they are built. Tests: `companies.test.mjs` shows an extra query name and a query on PATCH are refused; `tenancy-permissions.test.mjs` lists every route's opt-in.

**Status.** Accepted by the owner 2026-12-05. Applied in M04-C01.

## D55 · Form fields: required marker, check on leave, top-aligned rows, searchable long lists · 2026-12-05

**Context.** Reviewing the M04-C01 company form, the owner found three problems:
- Name was not visibly required, and errors appeared only after Save.
- Native dropdowns were unusable for long lists: 249 countries with no search and a popup larger than the dialog.
- An error under one field pushed the field beside it out of line.

**Choice (applied in M04-C01, `apps/web/DESIGN.md` Forms).**
1. Required fields carry a red `*`, and the form states "Fields marked * are required." Only Name is required for a company (BR-CUS-010, unchanged).
2. Each field is checked against the shared contract rules when the user leaves it (react-hook-form `onTouched`) and again on submit. Server field errors land on the same fields.
3. While an error shows, it replaces the field's hint.
4. Field containers are top-aligned (`.field`, `SelectField` and `ComboboxField` use `align-content: start`), so messages never move neighbouring fields. A browser test asserts that two inputs in a row keep the same top.
5. A new shared `ComboboxField` (hand-built ARIA combobox on a Radix Popover, no new dependency, as D53 chose for record pickers) is used for phone country (with calling codes), owner, reassign and the list's owner filter. It searches, fits a 320 px screen and keeps focus in its search box.

**Not changed.** Settings → General currency and time zone keep native selects. They move to `ComboboxField` when that screen is next changed (Tenancy, outside M04-C01).

**Status.** Accepted by the owner 2026-12-05, with the approval of M04-C01.

## D56 · Every required field shows a red asterisk · 2026-12-05

**Context.** D55 marked required fields in the company form only; forms whose fields were all required (sign-in, registration, password reset) carried no marker. The owner asked for one rule across the system: every required field shows `*` in the danger colour, recorded in the UI design rules.

**Decision (owner instruction, 2026-12-05).**
- `FormField`, `SelectField` and `ComboboxField` show a red `*` after the label of every `required` field.
- The marker is CSS-generated (`.label-required::after { content: "*" / ""; color: var(--danger) }`), so labels' accessible names stay unchanged ("Email", not "Email *"). The required state is announced from the input's `required` attribute or, for pickers, a visually hidden "Required.".
- Forms that also contain optional fields add "Fields marked * are required." (company form, onboarding, Settings → General).
- Fields newly marked `required`:
  - Settings → General: name, currency, time zone.
  - Onboarding: currency, time zone.
  - Invitation: email and role.
  - Change-role dialog: role.
  - Team name, and a team's "Add a member".
  - Their forms use `noValidate`, so the browser shows no popups of its own; the app's messages apply.

**Consequences.** Recorded in `docs/ui-ux.md` §9 and `apps/web/DESIGN.md` Forms. This supersedes D55's opt-in wording (`markRequired` is removed); D55's other rules stand.

**Status.** Accepted by the owner 2026-12-05.

## D57 · Company lists show a total and numbered pages · 2026-12-05

**Context.** Customers §G said `listCompanies` returns no total counts and pages by cursor only, so the list showed "Showing 1–20" with Previous and Next. The owner asked for "of N" and numbered pages (1, 2, 3 … 10).

**Decision (owner instruction, 2026-12-05).**
- `listCompanies` returns `total`: the number of companies matching the filters **inside the viewer's scope**. Hidden companies never count (threat row updated; AC-CUS-032).
- It accepts `page` (1–10,000) for numbered pages, computed with LIMIT and OFFSET in the same order as the cursor. `cursor` stays for API clients, so the change is additive; `page` and `cursor` together return 400.
- The list shows "Showing 21–40 of 342", Previous, numbered pages with ellipses (at most 7 buttons, so it fits narrow screens) and Next. The page is kept in the URL.

**Alternatives.** Keep the range without a total (rejected by the owner); estimated totals (`EXPLAIN` row estimates), which are cheap but inexact and not scoped.

**Consequences.**
- An extra `count(*)` per list request, filtered by scope and filters. OFFSET on deep pages is slower than cursors; measure in M09 against spec §K (100,000 contacts, 20,000 companies).
- The same choice for contacts and leads is decided in their chores, not here.

**Status.** Accepted by the owner 2026-12-05. Applied in M04-C01.

## D58 · Sign-up inside the invitation · 2026-12-06

**Context.** While testing invitations locally, the owner invited `alice.sales@yopmail.com`. Alice, who had no account, followed today's flow (WF-02 step 4, BR-TEN-016):
- "Create an account" opens a blank `/register`; the invitation token is not carried through.
- After verifying, the page offers "Continue to your workspace". Alice has no membership, so the app sends her to onboarding ("Create your workspace", `workspace-entry.tsx`), which looks as if the system made her a workspace of her own.
- To join, she must find the invitation email and open the link again.

This also deviates from the approved WF-02 edge-case row "Invitee's account does not exist yet: sign-up page with the email pre-filled", which the build does not do. The owner asked how production CRMs handle invitations and chose this option (option B of three) on 2026-12-06.

**Proposal.** Classified as a behaviour change (an operation, an auth rule and a threat control change). Scope is unchanged: invitations are already MVP (WF-02).
1. **Preview without signing in.** `previewInvitation` also answers a caller who is not signed in, returning only what the invitation email already shows (inviter name, workspace name, role) plus the invited address. Signed-in callers keep today's behaviour, including 403 `INVITATION_EMAIL_MISMATCH`.
2. **Two choices on the invitation page** when not signed in:
   - "Sign in": the login page has the invited address pre-filled and returns to the invitation (as today).
   - "Create your account": name and password; the email is fixed by the invitation and cannot be edited.
3. **New operation `registerAndAcceptInvitation`** (Tenancy-owned, `POST /api/v1/invitations/register`, `{token, name, password}`, a browser command with the usual Origin and CSRF checks). In one database transaction:
   1. lock the invitation and check it is Pending and not expired (as `acceptInvitation`);
   2. create the user through Identity's public interface with the email marked **verified**: possession of the single-use invitation secret proves control of the inbox, as a verification link does;
   3. accept the invitation and create the membership (as `acceptInvitation`, including its concurrency rules, AC-TEN-033);
   4. write the audit entries each module already writes for registration and `invitation.accepted`.

   Then start a session (Identity) and land in the workspace. Errors:
   - 400 `INVITATION_INVALID`, or the field errors for name and password;
   - 409 when a **verified** account already holds the address. The page then offers "Sign in". This tells the link holder nothing beyond what I-1 already discloses.
   - 403 for a failed Origin or CSRF check; 429 from the existing registration and acceptance limits.
4. **Rules kept.**
   - BR-IDN-001 (unique normalized email) and BR-IDN-004 (password rules).
   - BR-IDN-005 (only verified users sign in): satisfied, because the user is verified by the invitation.
   - BR-TEN-012 (never Owner), BR-TEN-013 (one Pending per address), the secret only in the URL fragment, and the 7-day single use.
   - Normal registration (`/register` with an emailed verification link) is unchanged for everyone else.
5. **Rule reworded.** BR-TEN-016 reads: preview of the invitation's own details needs only the secret; acceptance needs a signed-in user whose verified email matches, **or** an account created by `registerAndAcceptInvitation` for exactly that address.
6. **Invitation email text.** "Open this link to join. If you don't have an account yet, you can create one there", in place of "Sign in or create an account …, then open this link".
7. **Module boundaries.**
   - Tenancy owns the command and calls Identity's public interface only. Identity gains a `createVerifiedUser(tx, …)` that takes Tenancy's transaction, and reuses its existing session start.
   - Identity never depends on Tenancy, so the dependency direction (Tenancy → Identity) is unchanged.
   - This is a new cross-context transaction in one database. It needs no outbox or saga; it is recorded here as AGENTS.md requires.

**Accepted risk (needs the owner's explicit acceptance).** With today's flow, a forwarded or leaked invitation link alone cannot join: registration needs a fresh verification email that only the real inbox receives. With this proposal, whoever holds the link before it is used can create the account for the invited address and join with the invited role. Mitigations, all existing:
- 7-day expiry, single use, revoke, and resend replaces the secret (BR-TEN-013).
- The secret appears only in the URL fragment, never in logs (AC-TEN-040).
- The account belongs to the invited address, so the real owner can take it back with "Forgot password", which revokes every session (BR-IDN-003).
- Admins see who joined, and the join is audited.

Most invitation-based SaaS products accept this risk. The threat model's TM-07 control changes from "verified email must match" to "verified email must match, or the invitation secret itself verifies a new account".

**Alternatives.**
- **A. Keep today's flow, and carry the invitation through sign-up** (pre-filled email, return to the invitation after verifying). This matches the approved WF-02 row with no rule change and no new risk, but keeps the second email and the six-step path. Not chosen by the owner; it remains the fallback if the risk above is not accepted.
- **C. Passwordless (the link signs the user in each time).** This adds a new sign-in method with weaker session security and is outside the MVP. Rejected.

**Effect on SSO later.** None. Acceptance checks "signed in with the invited verified email", never "has a password". A future SSO sign-in reuses the same acceptance and Identity's user creation; only Identity changes then.

**Open questions for the owner (not decided here).**
- **[OPEN]** Accept the forwarded-link risk above. Without that, use alternative A.
- **[OPEN]** Where the chore sits in the roadmap: as a Tenancy correction chore before M04-C02, or later in M04.
- **[OPEN]** A user who registered normally but never verified and then accepts an invitation for the same address: does their pending registration become void, as when a competing registration is verified first? Follow Identity's existing rule, to be confirmed when the Identity specification is amended.

**Impact if accepted (applied in dependency order).**
- **Workflows:** WF-02 steps 4–6, its sequence diagram and its "account does not exist yet" edge row.
- **Threat model:** TM-07 control and its criteria.
- **Identity specification:** §E notes that the user is verified by an invitation; §H adds `createVerifiedUser` to the public interface. I-1 is unaffected.
- **Tenancy specification:** BR-TEN-016, §G `previewInvitation` (no sign-in for its own details) and the new `registerAndAcceptInvitation`, §J acceptance screen, the invitation email.
- **Tenancy criteria:** AC-TEN-031 (mismatch still applies when signed in) and AC-TEN-033 (concurrency, now also covering the new operation), plus new criteria for sign-up inside the invitation. IDs are assigned when this is applied.
- **Contract and tests:** the OpenAPI Tenancy module YAML; TC-TEN-006 (lifecycle) and TC-TEN-009 (browser flow).
- **Planning:** a new chore line in prompt.md, the traceability matrix, and the readiness checklist §4.

**Status.** Proposed 2026-12-06. Not applied to any approved document or code. Blocks nothing in M04.

## D59 · Contact lists show a total and numbered pages · 2026-12-06

**Context.** D57 gave the company list a visible total and numbered pages and left "the same choice for contacts and leads" to their chores. M04-C02 builds the contact list with the shared list layout from M04-C01.

**Choice.** `listContacts` takes the same `page` parameter (1–10,000, not with `cursor`) and returns `total`: the contacts matching the filters **inside the viewer's scope**. Hidden contacts never count, so the total reveals nothing a member cannot already list (Customers §I). The contact list shows "Showing 21–40 of 342", rows per page (20, 30, 50) and page numbers, as the company list does. Cursor paging stays (AC-CUS-025) and is what the company's Contacts section uses ("Show more", no count, AC-CUS-014).

**Why.** One list behaviour across Customers; the company and contact screens share the toolbar, page bar and URL rules.

**Trade-offs.** One extra count query per page, and OFFSET on deep pages, as D57.

**Alternative.** Cursor paging with Previous and Next only, as the wireframe drew it before D57. Reversible: the UI can drop the page bar without a contract change, since `page` and `total` are additions.

**Status.** Accepted by the owner 2026-12-06, with M04-C02. Applied in M04-C02. Leads decide their own list in M04-C03.

## D60 · One input-field table per write operation · 2026-12-06

**Context.** Required input fields are written in five places with different meanings: business-rule prose (BR-*), the specification's DB `Null` column (storage, not input), OpenAPI `required:` (on a response it means the key is always present, even when null; on an input it means the caller must send it), the `packages/contracts` Zod schemas, and the `required` prop typed by hand on each form field (D56). Nothing derives one from another or checks that they agree. Group rules (a contact needs a first or last name, BR-CUS-011) and conditional rules (a disqualify reason, BR-LEA-013; a loss reason, REQ-SAL-007) have no per-field form at all, so they exist only in prose. In implementation sessions this is where required fields have been missed.

**Choice (proposed).**
1. Every module specification's §G gets an **Input fields** table: one row per input field (or field group) per write operation, stating Required, Optional, At least one of (group) or Required if (condition), the update behaviour (unchanged when omitted, whether null clears), how the form marks it, and the BR/AC IDs. The business rules stay authoritative; the table restates them in one checkable place and defines "required" as "400 when missing or empty". Customers gets the table now (a correction: it restates BR-CUS-010 to 015 and changes no behaviour); Leads, Sales, Engagement and Tenancy get theirs before their next write chore, in that chore's design check.
2. When accepted, a later chore (not part of this decision's application) adds: a contract test per input schema comparing the OpenAPI `required:` list with the keys the Zod schema requires and asserting a 400 test exists for every Required, group and conditional row; a small helper so forms take `required` from the contract schema instead of a hand-typed prop; and one line in the API chore checklist (`docs/openapi/README.md`): "Input-field table, YAML `required`, Zod and form markers agree; every group and conditional rule has a negative test."

**Why.** One table per operation answers "what must I send" without reading five artifacts, and names the group and conditional rules a per-field flag cannot express. The test turns a skipped field into a failing check instead of a review finding.

**Trade-offs.** One more table per specification to keep current; the test and helper are extra code. No new dependency.

**Alternatives.** (a) Generate Zod and form rules from the OpenAPI YAML: removes duplication but changes how `packages/contracts` is built (hand-written, browser-safe); revisit only if drift continues after the check exists. (b) Status quo plus reviewer care: what has already been failing.

**Open.** `[OPEN]` How a form marks a group rule. D56 says every required field shows a red `*`; neither contact name field is required on its own, and today the contact dialog states "Enter at least a first or last name" with no marker. The owner decides whether that stays, or both fields carry `*` with the explanation, before the helper is built.

**Found while writing the Customers table (not changed).** `UpdateCompanyInput` and `UpdateContactInput` in the YAML use `minProperties: 2`, which accepts `{expectedVersion, phoneRegion}`; the Zod schemas reject that body ("Change at least one field"). The runtime behaviour is the stricter one; the YAML should say the same in the next Customers contract change.

**Status.** Proposed 2026-12-06. Customers §G table applied for the owner's review; nothing else applied.

## D61 · Lead lists show a total and numbered pages · 2026-12-06

**Context.** D57 (companies) and D59 (contacts, accepted 2026-12-06) gave Customers lists a visible total and numbered pages and left leads to M04-C03. The Leads specification §G and wireframe C03 predate D57: cursor paging with Previous and Next.

**Choice.** `listLeads` takes `page` (1–10,000, not with `cursor`) and returns `total`: the leads matching the filters **inside the viewer's scope** only, so it reveals nothing a member cannot list (Leads §I). The lead list shows "Showing 21–40 of 342", rows per page (20, 30, 50) and page numbers. Cursor paging stays (AC-LEA-018).

**Why.** One list behaviour across companies, contacts and leads, with the same page bar and URL rules.

**Trade-offs.** One count query per page and OFFSET on deep pages, as D57.

**Alternative.** Cursor paging with Previous and Next only, as specified before D57. Reversible: the contract only adds `page` and `total`.

**Status.** Accepted by the owner 2026-12-06, with M04-C03. Applied in M04-C03 and in the Leads specification §G.

## D62 · Required fields for contacts and leads · 2026-12-06

**Context.** The owner found that records could be created with almost nothing: a contact needed only a first or a last name (BR-CUS-011), a lead only one of five fields (BR-LEA-010), so a lead could be a bare phone number and a contact a bare "Sam". The owner asked for a minimal set of required fields for every resource, written down so later agents know which fields are required.

**Choice (owner decision).**
- **Company:** name required (unchanged, BR-CUS-010).
- **Contact:** **last name required**, and **at least one of email and phone**. First name, job title and company stay optional (BR-CUS-011 amended).
- **Lead:** **last name required**, and **at least one of email and phone**. **Company name stays optional**, because B2C leads have no company (owner, 2026-12-06). First name and source stay optional (BR-LEA-010 amended).
- **Where it is written:** each module specification's §G **Input fields** table, per write operation (the format proposed by D60): Customers §G and Leads §G. That table, the business rules, the OpenAPI input schemas, the `packages/contracts` Zod schemas and the forms must agree. CLAUDE.md points future agents to it.
- **Errors:** a missing last name is 400 under `lastName` ("Enter a last name."); a missing email-and-phone is 400 under `emailOrPhone` ("Enter an email address or a phone number.").
- **Forms:** a required field shows the red `*` (D56). A group rule ("email or phone") is one fieldset whose legend carries the `*` and a hint; its inputs carry no marker. This answers D60's open question on group markers.
- **Edits:** the last name can change but never be cleared; the last remaining email or phone cannot be cleared. Records created before D62 keep their data; their fields must be completed at the next field edit, while archive, restore, reassign and status changes still work on them.

**Trade-offs.** A walk-in or phone enquiry without a surname cannot be captured until one is asked; the API change is breaking for `createContact` and `updateContact` (`lastName` required and not nullable), acceptable because nothing is deployed (no clients).

**Database.** The new rule is enforced by the contract, the API and the forms. The database keeps the earlier checks for now: two records in the owner's local database break the new rule, a validated check would stop the migration, and a `NOT VALID` check would refuse archiving or reassigning them. `[OPEN]` Add the database checks in a small migration once those records are completed (readiness checklist).

**Affected.** Customers BR-CUS-011, §F note, §G table, AC-CUS-003; Leads BR-LEA-010, §F note, §G table (new), AC-LEA-001, AC-LEA-002; WF-03 happy path; OpenAPI `CreateContactInput`, `UpdateContactInput`, `CreateLeadInput`, `UpdateLeadInput`; `packages/contracts`; the contact and lead services and forms; their tests. The M04 wireframes (D53) predate this and still show the old minimum; the specification wins.

**Status.** Accepted by the owner 2026-12-06 and applied the same day.

## D63 · How duplicate hints match · 2026-12-07

**Context.** REQ-CUS-006 and REQ-LEA-006 ask for possible duplicates by email and phone (contacts, leads) and by domain and name (companies). D53 left open what counts as a company **name** match (exact, starts-with, contains) and asked M04-C04 to settle it. AC-CUS-022 needs a phone typed in national form with region GB to match the stored E.164 number, but the §G operations listed only `email`, `phone` and `excludeId`.

**Choice (proposed by the implementing agent, reversible).**
- **Company name:** the stored name **starts with** the typed name, case-insensitive, after trimming; `%`, `_` and `\` match literally. Exact name matches come first.
- **Company domain:** equal to the typed domain after the stored normalization (BR-CUS-012: lowercase, trailing dot dropped). No partial or `www.` matching.
- **Email:** equal after lowercasing (D03), the same rule the unique index uses.
- **Phone:** equal after reading the typed value as E.164 by BR-CUS-013: with a leading `+` as international, otherwise in `phoneRegion`, else the workspace default region. The hint operations gain an optional `phoneRegion` query parameter for this (AC-CUS-022).
- **Partial input:** a value that is not yet a valid domain or a readable phone **matches nothing** and returns 200, not 400, because hints run while typing. Missing both values, unknown parameters and over-long values are still 400.
- **Order and size:** domain matches, then exact names, then the most recently updated; at most five (§G).
- **Limit:** the 60 calls per minute per member (D33) is one shared window for all three hint operations and fails closed (503) without Redis, like the other abuse-sensitive limits (TM-24).

**Why.** Starts-with catches the common case ("Northwind" while typing "Northwind Traders") without suggesting every company that contains a common word; it also keeps the query a simple prefix match that a future index can serve.

**Trade-offs.** A longer typed name ("Northwind Traders Ltd") does not suggest a shorter stored one ("Northwind Traders"), and a word inside the name ("Traders") suggests nothing.

**Alternatives.** Exact only (misses the main case); contains (noisier; needs a trigram index sooner, M08); similarity scoring (Post-MVP).

**Affected.** Customers §G (`findDuplicateCompanies`, `findDuplicateContacts`), Leads §G (`findDuplicateLeads`), OpenAPI `docs/openapi/modules/customers/*` and `leads/*`. No acceptance criterion changes.

**Status.** Proposed 2026-12-07; accepted by the owner 2026-12-07 with M04-C04, as applied.

## D64 · D05 and D50 accepted with architectural constraints · 2026-12-07

**Context.** M05-C01 waited on D05 (current-state reports, explicit stage probabilities) and on two open D50 items (whether `STAGE_HAS_DEALS` reports a count; whether deals closed in an archived Won or Lost stage stay in the board's closed columns). The owner accepted both and set constraints so that later historical reporting needs no Sales redesign.

**Choice (owner decision).**
1. **Current-state reporting for the MVP (D05 accepted).** Reports reflect deals as they are now. Its limits are written in the [report definitions](requirements.md#report-definitions): earlier periods change after reopening, archiving or reassignment; open value and weighted forecast are current snapshots only; probabilities apply as they are now; no period snapshots, trends or learned probabilities.
2. **Append-only deal lifecycle history.** The planned `deal_stage_history` becomes `deal_history` (no table existed yet). Entry kinds: `CREATED`, `AMOUNT_CHANGED`, `STAGE_CHANGED`, `WON`, `LOST`, `REOPENED`. Each entry carries the workspace, the acting member (null for system changes), the request ID, the commit-time clock, and snapshots of pipeline, stage, category, probability and amount, plus the previous amount, closing amount and loss reason where they apply (Sales BR-SAL-024, §F).
3. **Transactional.** Each entry is written in the same transaction as the deal change it records; if either fails, neither commits (AC-SAL-049).
4. **Immutable.** No operation edits or removes an entry; the application role has insert and read only, and a trigger refuses updates and deletes. Only the M11 erasure purger removes entries with their workspace (BR-SAL-025, AC-SAL-047).
5. **Ready for future reporting without redesign.** Because every lifecycle point is snapshotted, historical reports, period snapshots and learned probabilities can later be built in Analytics through an added read in `sales/public.ts`. **Not built now.**
6. **Probabilities.** Open stages take integers 0–100; Won is fixed at 100 and Lost at 0, and `updateStage` refuses other values (BR-SAL-010, AC-SAL-045). Changing an Open probability never alters earlier history snapshots.
7. **Closed deals by category.** Board Won and Lost columns, `listDeals state=won|lost` and won and lost metrics group by category, including deals whose stage was later archived (BR-SAL-028, AC-SAL-050). This settles the D50 closed-column item.
8. **No hard deletion, no category change.** Pipelines and stages are only archived: no delete operation, no delete grant for the application role, restricting foreign keys from deals and history; the category trigger stays (BR-SAL-026, AC-SAL-046).
9. **No new assignments to archived stages.** Create, conversion, move and reopen into an archived stage or a stage of an archived pipeline return 400 `STAGE_ARCHIVED`; existing references stay (BR-SAL-027, AC-SAL-044, AC-SAL-051).
10. **`STAGE_HAS_DEALS` reports `openDealCount`.** Only Owner and Admin manage stages and they see every deal, so the count discloses nothing (BR-SAL-023, AC-SAL-006). This settles the other D50 item.
11. **Loose coupling.** Analytics reads Sales only through `sales/public.ts`; Sales never depends on Analytics; reports do not read Sales tables or rely on events (Sales §H, event catalog).

**Trade-offs.** An amount edit writes one more row; history rows are wider. Past-period totals still move in the MVP, accepted and documented.

**Alternatives.** Immutable period snapshots now; learned probabilities now; keep stage-only history. Not chosen: they add MVP scope, and the last would lose the data later features need.

**Scope.** No advanced analytics or period snapshots in M05 or M08. OpenAPI and automated tests for these rules are delivered by the M05 chores that own the criteria (prompt.md, traceability matrix); the Sales YAML does not exist yet.

**Corrections made with this package.** AC-SAL-006 (needs a deal) moves from M05-C01 to M05-C02, and AC-SAL-007 and AC-SAL-043 (need closed deals) to M05-C04, because the deals table arrives in C02 and closing in C04; M05-C01 keeps the parts it can test.

**Affected.** Sales specification (status, §A, REQ-SAL-008, BR-SAL-010, 023, new BR-SAL-024 to 028, §F `deal_history`, §G, §H, §I, §J, §L TC-SAL-003 and new TC-SAL-009, §M, §N now Ready); Sales criteria (AC-SAL-006, 010, 026, 034, 044 amended; AC-SAL-045 to 051 added); requirements report definitions (limits); Analytics BR-ANL-011 and §F note; domain model; database design; module registry; event catalog; sales-lifecycle workflows; roadmap; prompt.md M05 lines; traceability matrix; readiness checklist rows 6 and 6a.

**Still open.** How per-stage reports show archived stages (before M08-C04, Analytics §E).

**Status.** Accepted by the owner 2026-12-07 and applied the same day.

## D65 · Archived leads are not directly convertible · 2026-12-08

**Context.** M05-C03 recorded an open interpretation: the Leads specification did not say whether an archived Qualified lead could be converted, and the implementation allowed it. On approving M05-C03 the owner settled it.

**Choice (owner decision).**
1. An archived lead cannot be converted. `convertLead` returns 409 `LEAD_ARCHIVED` and creates or changes nothing (no contact, company, deal, audit entry, idempotency record or lead change).
2. The user restores the lead explicitly first (`restoreLead`, permission `leads.archive`, audited `lead.restored`), then converts it.
3. Archival is independent of the lifecycle status. Archiving and restoring keep the status, owner, produced-record IDs, activities and conversion history.
4. Restoring a Converted lead does not reopen it: converting it again returns 409 `LEAD_FINAL` (BR-LEA-015), so no duplicate conversion is possible.
5. Enforced in the Leads service under the lead's row lock, so a concurrent archive and conversion commit exactly one outcome; archive and restore already use the row lock and `expectedVersion`. The archived check runs before the status checks, so an archived lead always reports `LEAD_ARCHIVED`.
6. The UI hides Convert on archived leads; an archived Qualified lead's banner says to restore it first; a `LEAD_ARCHIVED` refusal closes the conversion dialog with that explanation.
7. An idempotent replay (same key and body) of a conversion that completed before the lead was archived still returns the stored result, as for every idempotent command; it creates nothing.

**Trade-offs.** One extra step for a user who archived a Qualified lead by mistake. No data or schema change.

**Alternatives.** Allow conversion of archived leads (the M05-C03 behaviour), optionally restoring them automatically. Not chosen: the owner wants archival to be an explicit gate.

**Affected.** Leads specification (status line, new BR-LEA-021, §G `convertLead` errors, §I threat row, §J Convert button, §L TC-LEA-006); Leads criteria (new AC-LEA-035); WF-10 failure table; prompt.md M05-C03 line; traceability matrix (REQ-LEA-008, M05-C03); Leads OpenAPI (`convertLead` description, shared 409 codes).

**Status.** Accepted by the owner 2026-12-08 and applied the same day, delivered with M05-C03.

## D66 · Archived deals do not move, close or reopen · 2026-12-08

**Context.** The Sales specification (§G) lists the errors of `moveDeal` and `reopenDeal` but does not say what happens to an archived deal. Archived deals are hidden from the board, the default lists and every report (BR-SAL-020); closing one as Won would also write a `deal-won` event and later an onboarding task for a deal nobody sees. D65 settled the same question for leads by requiring a restore first.

**Choice (proposed with M05-C04).**
1. `moveDeal` and `reopenDeal` on an archived deal return 409 `DEAL_ARCHIVED` and write nothing (no deal change, history, audit or outbox row).
2. The check runs under the deal's row lock, after the version check, so a stale request still reports `VERSION_CONFLICT`, and before the closed/open checks.
3. The deal detail offers no Move, Close or Reopen on an archived deal; restoring it brings them back.
4. Editing an archived deal's title or other fields (`updateDeal`) is unchanged; this decision covers stage changes only.

**Trade-offs.** One extra restore step. No schema change.

**Alternatives.** Allow stage changes on archived deals (nothing in the specification forbids it). Not proposed: an invisible deal could be won and produce an onboarding task.

**Affected.** Sales OpenAPI (`moveDeal`, `reopenDeal` descriptions; shared 409 codes); on acceptance, Sales specification §G (errors of `moveDeal` and `reopenDeal`) and a criterion in the acceptance criteria.

**Status.** Proposed 2026-12-08 with M05-C04; accepted by the owner with the chore's approval the same day. Applied to the Sales specification §G (status line, `moveDeal` and `reopenDeal` errors, the note below the table).

## D67 · Auth screens refined on the shared layout · 2026-12-08

**Context.** The owner asked (2026-12-08) to refine the M02 authentication screens without changing the authentication architecture, API contracts, schema or business rules: one shared layout and shared components, the existing navy and blue identity, 44–48 px controls, a 400–420 px form, meaningful brand-panel messaging, standard terms (Sign in, Create account, Send reset link), "Forgot password?" beside the password label, registration-to-sign-in navigation, the backend password policy on screen, accessible visibility toggles, inline validation, and verified loading, error, success, expired-link and rate-limit states. Approved DESIGN.md fixed a 28rem form column and a compact navy header below 768 px, and the panels had different widths per page (43.6 % sign in, 41 % registration).

**Choice (proposed).**
1. `AuthLayout` (features/auth) composes `AuthBrandPanel` and `AuthFormContainer` for every screen before a workspace, tenancy screens included. The form (`main`) comes first in the document and the panel (`aside`) is placed first visually, so reading and tab order start at the form. The panel is 40 % wide from 768 px on every page; below 768 px it is hidden and the logo sits above the heading.
2. Brand-panel copy describes only what ships (leads and contacts with duplicate hints, pipelines and the deal board, workspaces with roles, teams and invitations) and facts the backend enforces (reset links last 30 minutes, work once, and a reset signs you out everywhere). No customer claims, figures or legal text.
3. Tokens: `--form-width` 26rem (416 px); `--text-heading` clamp 1.75–2rem (28–32 px). Controls stay 44 px, radius 8 px, field gap 20 px. Colours are unchanged: the brief's border `#E2E8F0` (1.2:1 on white) and muted `#64748B` would lower contrast below the approved tokens, and the existing navy and blue already carry the identity.
4. Shared pieces: `FormField` gains `labelAction` (end of the label row); the password toggle moves into `PasswordInput` (`components/shared`), now an eye icon with the same names ("Show password", "Hide confirm password"); `SubmitButton` (`components/shared`) gives the pending label, spinner and disabled state; `ErrorState` is the form-level error; `AuthStatusView` shows outcomes (link sent, verified, updated, link incomplete or unusable) and moves focus to its heading when it replaces a submitted form; `AuthFooter` holds the "New to Folio CRM? Create account" style links; `PasswordRequirements` shows "Use 12 to 128 characters." from `validPassword` in @folio/contracts.
5. Fields are checked on blur (D55, `afterGesture`) and on submit with the contract's own rules, so the two cannot disagree.
6. Errors: a 429 says how long to wait from `Retry-After` ("about 14 minutes"); errors the user cannot fix from the message (unavailable, forbidden, unknown) show "Reference: {requestId}". Credential, registration-conflict and link messages are unchanged, so nothing new is revealed about accounts.
7. A second submit while one is in flight is ignored (registration, verification, recovery, sign in and sign out), instead of aborting and replacing the first request.

**Trade-offs.** The tablet panel (307 px at 768 px) is narrow but keeps the brand; the form column there is about 397 px. Three DESIGN.md values change.

**Alternatives.** Hide the panel below 1024 px (more room for the form on tablets, less brand); keep per-page panel widths (no visual reason found). Adopt the brief's colours exactly (contrast loss, see 3).

**Affected.** apps/web/DESIGN.md (Layout, Tokens notes, Forms), docs/ui-ux.md §4 note on auth forms, auth browser tests (copy and panel width assertions).

**Status.** Proposed 2026-12-08; accepted by the owner with the auth UI refinement the same day. Applied to apps/web/DESIGN.md and docs/ui-ux.md.

## D68 · Verification, post-login and onboarding refinement · 2026-12-08

**Context.** The owner asked (2026-12-08) to refine the M02 verification and M03 onboarding experience without changing architecture, API contracts, tenant boundaries or business rules, and to document and ask before anything that needs an API or business-rule change. Inspection found that verification already consumes the token only on an explicit button press (the token is in the URL fragment, never sent on page load), that the API already lets a pending account with matching credentials request another link (REQ-IDN-001), that `listMyWorkspaces` returns only active memberships, and that onboarding already had searchable lists, time-zone offsets, an idempotency key and a server-side transactional provisioning path.

**Choice (proposed).**
1. After registering, "Check your email" shows the address just typed, the 24-hour expiry, "Resend verification email", spam/junk guidance, "Use a different email address" (back to the form with name and password kept, email emptied and focused) and "Back to sign in". Resend repeats the same registration request; the submitted details stay in page memory only, so a reload ends the view (registering again with the same details sends another link). A 60-second client pause follows each send; it is a courtesy, not a limit: the server's registration limit (20 per 15 minutes per address) is the enforced one, and a 429 extends the pause to its `Retry-After`. A 409 on resend reads "This email address may already be verified. Try signing in."
2. The confirmation page is headed "Verify your email address" (distinct from "Check your email"), with "Verify email address" and an ignore note. Success leads to sign-in. Invalid, expired and used links stay one view (AC-IDN-003 returns one code on purpose); it explains the 24-hour, single-use rule and offers "Sign in" and "Get a new link".
3. /login no longer shows "You're signed in": a signed-in user (after signing in, or arriving signed in) goes to the invitation they came for, otherwise to `/workspaces`, which opens the only active workspace, offers the choice among several, or starts onboarding when there is none. "One active workspace" now ignores workspaces awaiting erasure (they cannot be opened and stay visible in the switcher). Every target page authorizes again on the server.
4. Onboarding: a two-step indicator (Account verified, Workspace setup) on a first workspace; a name placeholder; shorter hints; calling codes beside phone countries; the shared `SubmitButton` and `ErrorState` (with request reference); a "Workspace created. Opening …" status before the redirect. The currency is offered, not pre-filled, as "Suggested from your browser settings: GBP · British Pound. Use GBP", because currency locks with the first deal (BR-TEN-021). The suggestion maps the browser region to its ISO 4217 national code (region code plus a letter) with a short table for shared currencies (euro, US dollar, East Caribbean dollar, and others). The phone country is suggested only from a region the browser's language settings name ("en-GB"); a bare language is no longer expanded to its likely region ("en" became the United States, the mismatch the owner's review found).

**Proposals that need an API or business-rule change (not implemented; owner decision).**
- P-1 Login says "verify your email first" to an unverified account. Conflicts with AC-IDN-004 and BR-IDN-006-style enumeration safety: it would reveal that an address is registered. Recommendation: keep the generic 401.
- P-2 A resend endpoint that takes only an email address, answers 202 whatever the address, and has a per-account limit. Would let resend survive a reload and stop one address being sent many links from many networks. Today the per-address (network) limit is the only one on registration.
- P-3 A "my pending invitations" read for the signed-in user, so post-login navigation can offer invitations without the email link. No such operation exists in Tenancy §H.
- P-4 Open the last-used workspace when the user has several. Needs a stored preference (server-side, so it follows the user and is cleared on membership change) and a ui-ux §7 change ("Otherwise the user chooses").

**Trade-offs.** Resend holds the password in page memory while the view is open (as the form did before submit). Locale suggestions come from language settings, not location, so they can still be wrong; nothing is forced and the currency is never pre-filled. Changing the address leaves the earlier unverified account in place (SEC-02, open).

**Affected.** Web only: `app/{register,verify,login}/page.tsx`, `features/auth/{verification-pending.tsx,auth-status-view.tsx,split-screen.css}`, `features/tenancy/{onboarding.tsx,options.ts,workspace-entry.tsx}`; browser tests in `apps/api/tests/` (auth UI, registration, sessions, tenancy, tenancy members); docs/ui-ux.md §4 note.

### D68 R-1 · Session loading on sign in and sign out (review finding) · 2026-12-09

**Context.** The owner reported (2026-12-09) that signing in and out showed a "Checking session…" message with skeleton bars before the real screen. Inspection found that every visit to /login started in a loading state and hid the form until `/auth/me` answered; a return to the tab or a change in another tab ran the check again, hid the form and cleared the typed input; after sign in, /workspaces ran a second check behind a second "Checking session…" screen; sign out gave no feedback; concurrent checks were not shared; and a session found expired by a data request did not reach the session gate. The owner chose a client-side fix within D68, with no change to authentication architecture, session contracts or cookies.

**Choice (proposed).**
1. `features/auth/session.ts` stays the one session layer. It now keeps what this tab last confirmed about the session in memory (never in storage), shares one request among concurrent checks, and keeps an epoch that goes up on every sign in, sign out and change announced by another tab. A check overtaken by such a change is repeated, never returned. Sign in, sign out and checks still run under the cross-tab Web Lock. A 401 on a check (or on sign out) means signed out; network and server failures throw and are reported as such.
2. /login renders the form at once. The check behind it navigates a signed-in user on (invitation or workspace entry, as D68 item 3) or shows `ErrorState` with the request reference and a retry beside the form. Checks after a tab switch or a change in another tab are quiet and never clear typed input. Right after sign out, /login asks nothing.
3. Sign in keeps the pending button from submit until the next page replaces /login; a second submit is ignored. No artificial delay.
4. `SignedIn` renders at once when this tab already knows the identity and checks again behind the page; a cold load shows the page's own loading layout (workspace entry's loading view on /workspaces, the shell skeleton on /w). Sign out shows "Signing out…", makes the page inert until /login replaces it, and leaves the page usable with a visible `ErrorState` (reference, retry) when it fails.
5. A data request that finds the session ended tells the gate in every tab, which clears cached data and sends the user to sign in.

**Future improvement (not decided).** Resolve the session on the server (a server component or proxy reading the session cookie) so the right screen is the first paint. It would remove the one remaining flash, the sign-in form shown for one request to a signed-in user who opens /login in a new tab. It changes how pages are rendered and authenticated and needs an architecture decision.

**Trade-offs.** The in-memory identity is navigation state only: every API call is still authorized, and it is cleared on sign out, on any announced change and on an expired session. The epoch guard is defence in depth: the shared Web Lock already orders a check started before sign out ahead of it, so the browser test cannot tell the guard apart (recorded in the review log).

**Affected.** Web only: `features/auth/{session.ts,public.ts}`, `app/login/page.tsx`, `features/tenancy/{session.tsx,api.ts,app-shell.tsx,workspace-entry.tsx}`, `app/{workspaces,onboarding,reset-password}/page.tsx`; new browser test `apps/api/tests/session-loading-browser.test.mjs`; docs/ui-ux.md §4 note.

**Loading text standard (owner, 2026-12-09).** The owner set the "Loading indicator text standards" now in docs/ui-ux.md (no visible loading text for navigation, initial fetching or background checks; skeletons; contextual text only for user actions and long blocking work; no technical wording; screen-reader announcements; never hide a usable interface; never render protected content before session and workspace context are resolved). Applied here to workspace entry ("Loading your workspaces…" is now announced, not shown) and the invitation page ("Checking your invitation…" and "Loading the invitation…" become a skeleton with an announcement), lead conversion ("Loading pipelines…" becomes a skeleton of the deal row) and the contacts company filter (the picked name shows at once; a pasted URL shows a skeleton, not "Loading…"). `SignedIn` renders at once only with an identity this tab received from the server (sign in or a check), epoch-guarded; workspace pages still resolve membership behind the shell skeleton.

## D69 · Code comments explain why · 2026-12-09

**Context.** The owner asked (2026-12-09) for a review of every source comment and a production-grade commenting standard that future work follows. The review found comments that were mostly sound in substance (lock order, RLS, enumeration safety, race handling, accessibility rationale) but carried heavy provenance: chore and milestone IDs, requirement, criterion and workflow lists, decision IDs, specification section pointers, review finding IDs and schema paths, about 480 lines in production code. Some had gone stale ("conversion arrives in M05-C03" after conversion shipped).

**Choice (proposed).** The rules in [engineering standards § Code comments](engineering-standards.md#code-comments), summarized in CLAUDE.md: comments explain why; TSDoc where an export's contract is not in its signature; production code cites at most the `BR-*` rule a check enforces; no chore, milestone, requirement, criterion, workflow, decision, review or section IDs, doc paths, history or plans in production code. Tests keep `TC-*` and `AC-*` IDs because [testing](testing.md#traceability) and the traceability check rely on them, and may cite the `BR-*` or decision ID they pin.

**Applied.** Comment-only changes across `apps/api/src`, `apps/web`, `packages`, `scripts` and CSS, and milestone references in `apps/api/tests`. No code, contract, schema, test assertion or behaviour change. CI and `infrastructure/` comments were cleaned the same way with the owner's approval. Hand-written SQL migrations were not edited (applied history).

**Trade-offs.** A reader can no longer jump from a line to its requirement or chore; the traceability matrix, the tests' IDs and `git log -S` serve that purpose. Rule IDs stay where a check enforces a specified rule, so the full rule is still one search away.

**Alternatives.** Keep every ID (precise but noisy, and IDs go stale as chores close); remove all IDs including `BR-*` (cleaner, but the specification's exact rule becomes hard to find from the code).

**Status.** Proposed 2026-12-09; applied for owner review.

## D70 · Loading-state architecture · 2026-12-09

**Context.** The owner asked (2026-12-09) for one loading-state architecture across the web app, building on the session-loading work in D68 R-1. An audit of every page, then a real-browser probe against a production build, found:
- The pattern was mostly consistent already: TanStack Query, layout-shaped skeletons and `keepPreviousData` for list parameters.
- Following a link gave no feedback until the next page arrived: there was no `loading.tsx`, and with the route payload held for 1.5 s the old page stayed on screen with nothing busy.
- Every list, detail and settings view checked `isError` before `data`, so a failed background refetch replaced valid data with an error. In the probe, a lead whose status change had succeeded vanished behind a 503 from the refetch that followed. By code reading (not reproduced), the workspace settings form had the same branch, so a failed refetch there would also have discarded unsaved input.
- Loading regions were `role="status"` with only an `aria-label` and `aria-hidden` children, so screen readers had nothing to announce.
- Action buttons built their pending state by hand, without the spinner the auth buttons have.
- Offline, a first load paused silently behind its skeleton.

**Choice (proposed).**
1. Five categories, each with one owner (ui-ux §10 table). No global loading flag, overlay, store or new library.
2. Routes: `loading.tsx` at the workspace root and in each section, rendering `PageSkeleton`. The shell and the settings tabs stay mounted.
3. Reads: `failureScope(query)` in tenancy's transport. With data shown, a network, 5xx or 429 failure keeps the data and shows `RefreshFailure`; any other status is authoritative and drops the data. Queries use `networkMode: "always"`.
4. Actions: `Button` gains `pending` and `pendingLabel` (disabled at once, spinner, label); every hand-written variant is migrated.
4a. Lead conversion: a failed pipelines load shows `ErrorState` with retry in the Deal section instead of "No pipeline has an open stage yet" (review finding W-S3). The rest of the conversion stays usable.
5. Accessibility: skeleton containers are `aria-busy` with one `LoadingStatus` announcement; secondary shell regions only `aria-busy`.
6. Timing: no delayed or minimum-duration indicators, because the skeleton is the first paint; the existing motion tokens; reduced motion stops the spinner.

**Workspace switch.** With route boundaries, the router prefetches on hover. When the switcher menu closed over the sidebar, the router prefetched the old workspace's route code before the switch committed, and the TC-TEN-009 check (no request for the previous workspace) failed. The request carried no workspace data, but the check is not loosened. Instead the switch runs as a React transition, and the old workspace's navigation is `inert` until the new workspace renders.

**Alternatives.** A global top progress bar driven by link clicks: it needs a wrapper around every `Link` (Next.js has only per-link `useLinkStatus`) and leaves the stale page looking current. Keeping data on every refetch failure: it would show records the server says are gone or forbidden. A 150–200 ms delay before skeletons: it leaves the area blank or stale for that time.

**Trade-offs.** The route skeleton and then the page's own data skeleton can appear one after the other (different shapes, both under 0.1 layout shift). A link clicked before Next.js has prefetched it waits one round trip for the skeleton (W-L1). Offline, anything that changes the URL fails in the router before any query runs. That covers list filters, sort and pages, which live in the URL, and the browser shows its own offline page (W-L2). Only loads inside a page get the in-app connection message. Each view applies the failure scope itself, guarded by the checklist and `loading-states-browser.test.mjs`.

**Affected.** Web only. New: `components/ui/spinner.tsx`, `components/shared/{loading-status,page-skeleton}.tsx`, six `app/w/[workspaceId]/**/loading.tsx`. Changed: `components/ui/button.tsx`, `components/shared/{error-state,confirm-dialog}.tsx`, `features/tenancy/{api,public,session,app-shell,…}`, and the list, detail and settings views of customers, leads, sales and tenancy. New browser test `apps/api/tests/loading-states-browser.test.mjs`. No API, contract, schema, authorization or business-rule change.

**Status.** Proposed 2026-12-09; applied for owner review.

## D71 · Motion scale and overlay motion · 2026-12-09

**Context.** The owner asked (2026-12-09) to refine the application shell, sidebar, header, workspace switcher, user menu and home page, with the shared design system and motion first, because every module inherits them. The owner supplied a motion table (120–150 ms small interactions, 200 ms modals, 200–250 ms sidebar, 250 ms drawer) and a token sketch. An audit of the web app found:
- Dialogs, the mobile drawer, dropdown menus, the combobox popover and toasts had no motion at all: they mounted and unmounted in one frame. The sidebar swapped grid columns at once and rendered its labels conditionally, so they popped in and the icons jumped sideways.
- Radix keeps a closing element mounted only while a CSS **animation** runs on `data-state="closed"`; transitions are ignored. Exit motion therefore needs keyframes.
- `@theme inline` in `tailwind.css` maps Tailwind names to design-system tokens of the same name (`--radius-control: var(--radius-control)`). Tailwind emits theme variables it finds referenced in its scanned sources, which include `design-system.css`, into an unlayered `:root` block that loads last. That redefined `--radius-control` as itself. The cycle makes it invalid, so every `rounded-control` element and the auth `.primary-action` buttons rendered with square corners. Confirmed by compiling HEAD's stylesheet and measuring computed styles in Chromium (0px before, 8px after). The new `--ease-*` tokens hit the same trap, which first showed as `animation-name: none`.
- Dialogs opened from state (every create and edit form) have no `DialogTrigger`, so Radix returned focus to the page body on close instead of the opener (DESIGN.md requires the opener).

**Choice (proposed).**
1. Tokens in `design-system.css`: `--motion-fast` 120 ms, `--motion-quick` 150 ms, `--motion-normal` 200 ms, `--motion-slow` 250 ms; `--ease-standard`, `--ease-enter`, `--ease-exit`; `--radius-item` 6 px. `--motion-control` and `--motion-surface` stay as aliases (surface moves from 180 to 200 ms, per the owner's table).
2. Shared overlay classes `motion-backdrop`, `motion-dialog`, `motion-drawer`, `motion-popover`, `motion-toast`, applied once in `Dialog`, `Sheet`, `DropdownMenu`, the combobox popover and `Toast`. Entry decelerates and exit accelerates and is shorter. Only opacity, `scale` and `translate` animate. A closing overlay takes no pointer events.
3. `Toast` keeps the dismissed message rendered, hidden from assistive technology, until its exit animation ends.
4. The sidebar animates `grid-template-columns` over 250 ms. Labels stay rendered and fade, remaining the links' accessible names. Paddings are fixed so icons do not move, and items follow the owner's 40 px height and 18 px icon.
5. Reduced motion: every keyframe rule sits inside `prefers-reduced-motion: no-preference`, so with `reduce` nothing animates and Radix unmounts at once. Transitions carry `motion-reduce:transition-none`.
6. `@theme inline reference` in `tailwind.css`: utilities still resolve to the design-system values, and no self-referencing variable is emitted.
7. `DialogContent` remembers the focused element when it opens and returns focus there on close, unless the caller's `onCloseAutoFocus` already placed it.

**Alternatives.** Motion (Framer Motion) or `tw-animate-css`: a new dependency for what CSS keyframes and Radix presence already do. CSS transitions with `forceMount` and manual unmount timers: more code in every component and easy to get wrong on rapid toggling. Renaming the design-system tokens to avoid the Tailwind namespace: churn across every stylesheet for the same result as `reference`.

**Trade-offs.** While a modal closes (150 ms), Radix keeps the page inert until the element unmounts, so a click on the page in that window is lost. This is the cost of exit motion with Radix modals. Users who prefer reduced motion get none of it.

**Affected.** Web only. Changed: `app/design-system.css`, `app/tailwind.css`, `components/ui/{dialog,sheet,dropdown-menu,button}.tsx`, `components/shared/{toast,combobox-field}.tsx`, `features/tenancy/{app-shell,workspace-switcher}.tsx`, `apps/web/DESIGN.md`, `docs/ui-ux.md`. New browser test `apps/api/tests/motion-browser.test.mjs`. No API, contract, schema, authorization or business-rule change.

**Status.** Proposed 2026-12-09; applied for owner review. Steps 2 to 4 of the request (shell and switcher, header and home, permission-aware getting started) are not started and wait for this review.

## D72 · Grouped sidebar and workspace switcher · 2026-12-09

**Context.** Step 2 of the owner's shell refinement request (2026-12-09), after D71. The owner asked for navigation grouped into Workspace, Customers, Sales and Administration, configuration-driven and permission-aware; a remembered collapse preference; collapsed-state tooltips; and a switcher with better selected state, roles, long names, many workspaces, loading and errors. On the grouping, the owner added: "make sure when group sidebar no extra space between sidebar list when collapse". DESIGN.md had deferred remembering the collapsed state "until a reason exists"; this request is that reason.

**Choice (proposed).**
1. Navigation config becomes groups of items (`NavGroup`, `NavItem`), each item with its permission; a group with no permitted item is hidden. Each group's links are a list named by its heading.
2. Collapsed, a heading's grid row goes to `0fr` and the group adds no gap, so every icon is exactly 2 px from the next (verified: 42 px steps for 40 px items).
3. `Tooltip` primitive on Radix Tooltip (already in `radix-ui`), layer 70, 120 ms fade; on hover and keyboard focus; disabled while expanded without changing the React tree, so toggling never remounts a link or moves focus.
4. Collapsed state in `localStorage` (`folio.sidebar.collapsed`). The shell renders only in the browser behind the session gate, so there is no server/client mismatch; blocked storage falls back to expanded. The width animates only after a toggle.
5. Switcher: heading, rows with mark, two-line name and role, tinted current row with a check, list scrolling inside the menu with "Create workspace" pinned, opening on the current workspace. "Create workspace" is disabled with the reason when the user already owns 10 workspaces, counted from the same list the server counts (BR-TEN-022); the server still returns 403 `WORKSPACE_LIMIT`. Loading and a failed load with reference and Try again happen inside a menu that stays mounted.
6. The navigation scrolls on its own; the collapse control stays pinned.

**Defect found on the way.** In TanStack Query v5 a refetch of a query with no data resets it to `pending`. The switcher returned its skeleton for `pending`, which unmounted the open menu when the user pressed Try again. The menu now stays mounted through loading, and focus moves to the first item when the answer arrives.

**Alternatives.** A cookie for the collapse preference, so the server-rendered loading skeleton could match: it would be sent with every request for a display preference. Per-workspace mark colours (as in the owner's reference image): more colours than the one-accent rule in DESIGN.md allows, so marks stay navy; owner's call. Dividers between groups when collapsed: the owner asked for no extra space.

**Trade-offs.** The loading skeleton before the shell is server-rendered expanded, so a user with a collapsed preference sees the skeleton at 240 px for the moment before the shell appears at 64 px (W-S1). The switcher's focus moves to the current workspace two frames after opening.

**Affected.** Web only. New: `components/ui/tooltip.tsx`, `apps/api/tests/shell-browser.test.mjs`. Changed: `features/tenancy/{app-shell,workspace-switcher,labels,api}.ts(x)`, `app/{design-system,tailwind}.css`, `apps/api/tests/motion-browser.test.mjs`, `apps/web/DESIGN.md`, `docs/ui-ux.md`. No API, contract, schema, authorization or business-rule change.

**Status.** Proposed 2026-12-09; applied for owner review. Steps 3 (header: breadcrumbs, user menu) and 4 (home getting-started) are not started.

## D73 · Header breadcrumb and user menu · 2026-12-09

**Context.** Step 3 of the owner's shell refinement request (2026-12-09): breadcrumbs that reflect the route, a refined user menu and avatar, and "only expose account actions that are implemented". The owner's reference showed "My profile" and "Account security" items. No such pages exist in the web app (the routes are sign in, registration, verification, password recovery, workspaces, onboarding, invitations and the workspace sections), so offering them would be placeholder navigation, which ui-ux §12 forbids.

**Choice (proposed).**
1. Breadcrumb from the navigation configuration: group (except the Workspace group), section, then the settings sub-page or the record kind on a detail page (`record` on each section: Company, Contact, Lead, Deal). The section links back to its list from deeper pages; the last step carries `aria-current="page"`. Below 768 px the group step is hidden.
2. A shared `Avatar` (the initial, decorative) for the header trigger and the menu.
3. User menu: avatar, full name (two lines at most) and email (wrapping anywhere), then Sign out. Nothing else until those pages exist.

**Alternatives.** The record's name as the last breadcrumb step: it needs each detail page to publish its loaded name to the shell (shared state across the shell boundary) and repeats the page heading. The owner's profile and security items as disabled entries: they would still advertise features that are not in the MVP plan as built.

**Trade-offs.** On a detail page the breadcrumb says "Deal", not the deal's name.

**Affected.** Web only. New: `components/ui/avatar.tsx`. Changed: `features/tenancy/app-shell.tsx`, `apps/api/tests/shell-browser.test.mjs`, `apps/web/DESIGN.md`. No API, contract, schema, authorization or business-rule change.

**Status.** Proposed 2026-12-09; applied for owner review. Step 4 (home getting-started actions) is not started.

## D74 · Workspace home getting-started steps · 2026-12-09

**Context.** Step 4 of the owner's shell refinement request (2026-12-09): "Replace the static workspace-ready message with permission-aware getting-started actions based on actual workspace data. Do not implement M08 analytics or future notification features." The owner's reference listed create your workspace, add your first contact, configure your pipeline and invite team members. No specification defines a home page, so the steps follow the reference. Each one is judged from data the API already returns; no new endpoint, field or stored checklist.

**Choice (proposed).**
1. Steps and their completion:
   - Workspace: always done.
   - Contact: the default contacts list has a total above zero. That counts what the caller can see, and it shares the list's cache, so creating a contact updates it.
   - Pipeline: an active pipeline exists.
   - Team: more than one active member. Non-expired pending invitations are shown as progress, only to roles with `invitations.manage`, the only roles that may list them.
2. Permissions:
   - A step appears only with its read permission: `contacts.read`, `pipelines.read`, `members.read`.
   - Its link appears only with the permission to act: `contacts.create`, `pipelines.manage`, `invitations.manage`. Otherwise the row says who can.
   - Queries for unreadable data are not sent (`enabled`).
3. States per step: a skeleton while loading, an error with reference and Try again on a failed first load, and data kept on a failed refresh with the shared refresh notice (D70).
4. Module boundaries:
   - The home page moves to `features/home`, which imports tenancy, customers and sales only through their public interfaces and is imported only by the route. Keeping it in tenancy would have made tenancy and customers import each other.
   - Customers' public interface gains `useContactTotal`, tenancy's gains `useInvitations`, and sales' `usePipelines` gains an `enabled` flag.
5. Copy: the page title becomes "Welcome, {name}" and the workspace name moves into "You are a {role} in {workspace}." Two TC-TEN-009 assertions, the heading with the workspace name and "You are an Owner in this workspace.", now wait for that sentence, which carries the same workspace name and role.

**Alternatives.** A stored, dismissible checklist: it needs a schema change and invents state the data already shows. Counting all contacts rather than visible ones: there is no endpoint for it, and a Rep's view would disagree with their Contacts list. A dashboard of counts: M08 scope.

**Trade-offs.** For a Rep who sees no contacts, the contact step stays open even if colleagues have added some. The panel stays on the page once complete; there is no dismiss.

**Affected.** Web only. Moved: `features/tenancy/workspace-home.tsx` → `features/home/workspace-home.tsx` (rewritten). New: `features/home/public.ts`, `apps/api/tests/home-browser.test.mjs`. Changed: `app/w/[workspaceId]/page.tsx`, `features/customers/{queries,public}.ts`, `features/tenancy/public.ts`, `features/sales/queries.ts`, `components/shared/page-header.tsx` (long titles wrap), `apps/api/tests/tenancy-browser.test.mjs` (two assertions), `apps/web/DESIGN.md`. No API, contract, schema, authorization or business-rule change.

**Status.** Proposed 2026-12-09; applied for owner review. This completes the four steps of the request.

## D75 · Activities: C01 interpretations · 2026-12-10

**Context.** M06-C01 (activities and quick log) needs a few choices the Engagement specification leaves open. None changes a business rule the specification states; each is reversible.

**Choice (proposed).**
1. **`getTimeline` arrives in C01, for the record's own activities only.** AC-ENG-001 and AC-ENG-007 are about what a timeline shows, and the author needs the version to edit. The operation, its query and its response follow §G. It returns the unarchived activities logged directly on the record, newest first by `occurredAt`, then by ID (the order of the §F index). M06-C02 adds the W11 composition, the "From lead" marker and the 500-record bound to the same operation.
2. **Permission names.** The specification gives the grants but no names. The catalogue gains `activities.read`, `activities.log` and `activities.update` for every role, and `activities.archive` for Owner and Admin. The service then enforces visibility (BR-ENG-011) and authorship (BR-ENG-012).
3. **Archived activities.** Editing one is 409 `ACTIVITY_ARCHIVED`, a new conflict code. Archiving one again is 409 `ALREADY_ARCHIVED`, as for other records. Archived activities are not restored in the MVP, because §G has no restore operation.
4. **Order of refusals on an edit:** hidden or missing (404), then not the author (403), then archived (409), then a stale version (409). An author who can no longer see the target gets 404, because hidden records look missing.
5. **Archived targets.** An activity can be logged on an archived record that the member can still see. BR-ENG-011 asks only for visibility.
6. **Subject and time.** The subject is single-line, like every name or title (validation standards). The description keeps line breaks. The 5-minute limit is checked against the API server's clock. There is no lower bound on `occurredAt`; none was stated.
7. **Cross-module reads.** Leads' and Sales' public interfaces gain `assertVisible`, as their specifications list for Engagement (registry row 10).
8. **UI placement.** The Activity section, with the quick form above the list, sits under the details on the lead, contact and company pages and on the deal's Overview tab. "When" starts at now in the workspace time zone and is sent only if the member changes it, so an unchanged form logs the server's "now".

**Alternatives.** Leaving the timeline read to C02 would have left logged activities invisible and made editing untestable from the UI. Treating archived activities as missing (404) for edits would hide the reason from the author.

**Affected.** New: Engagement API context, `activities` table (migrations 0021 and 0022), Engagement contract, `features/engagement`. Changed: the Tenancy permission catalogue, Leads' and Sales' public interfaces, and the four record detail pages.

**Status.** Proposed 2026-12-10; applied in M06-C01 for owner review.

## D76 · Timelines: C02 interpretations · 2026-12-10

**Context.** M06-C02 composes timelines per W11 with the TA-2 reads and `convertedLeadsFor`. BR-ENG-022 bounds a timeline at 500 related records but does not say which 500, and the Leads signature has no bound. None of the choices below changes a business rule the specifications state; each is reversible.

**Choice (proposed).**
1. **Which 500.** Related records are only those the viewer can see; hidden ones never count towards the bound or the notice (AC-ENG-011). Archived and closed records count, because their history still belongs to the record. The root record is not one of the 500. For a company, deals come first, then contacts, each newest-created first (then by ID), so a company with very many people still shows every deal's history. For a contact or deal, converted leads come newest conversion first.
2. **Contract.** `getTimeline` keeps its operation ID and query. Each item becomes a `TimelineActivity`: the `Activity` plus `fromLead` (true for activities on a lead the record was converted from). The page gains `relatedHistoryTruncated`, true when more than 500 visible related records exist. Both are additive response fields.
3. **W11 as written.** A contact adds the leads converted into it; a company adds its contacts and deals; a deal adds the lead it came from; a lead adds nothing. A company does not add leads converted into it, a contact does not add its deals, and nothing is transitive (a company does not add its contacts' leads).
4. **Owner-side reads.** `contactIdsForCompany(tx, actor, companyId, limit)` and `dealIdsFor(tx, actor, {companyId?, contactId?}, limit)` follow TA-2; given both, `dealIdsFor` returns deals of the company or with the contact, each once. `convertedLeadsFor(tx, actor, {contactId} | {companyId} | {dealId}, limit)` gains the `limit` its Leads signature lacks, so no read is unbounded. Each returns visible IDs only and does not check the record it is asked about; Engagement checks the root first.
5. **Paging.** The related set is recomposed on every page and the cursor stays bound to the workspace and the record, so a visibility change applies at once and keyset paging (occurred_at descending, then ID) stays free of repeats.
6. **UI.** An activity logged on another record than the page's shows a badge ("From lead" in the accent tone; "Contact" or "Deal" neutral) and an "Open lead/contact/deal" link. Record names are not shown, because Leads and Sales do not offer `summaries` yet. The notice reads "Some related history is not shown. This timeline includes activity from up to 500 related records."

**Alternatives.** Contacts before deals, or splitting the budget between them: no stated reason to prefer either, and splitting makes the cut harder to explain. Counting hidden records towards the bound: would let the notice reveal that hidden records exist. Adding names through new `summaries` reads: more cross-module surface than this chore needs.

**Affected.** Engagement `getTimeline` (contract, service, web timeline); Customers, Sales and Leads public interfaces gain one read each. No migration.

**Status.** Proposed 2026-12-10; applied in M06-C02 for owner review.

## D77 · Test concurrency and lint scope · 2026-12-10

**Context.** Full `pnpm test` runs failed intermittently: with 7 test files in parallel on an 8-thread machine, 50 concurrent board reorders waited longer than the pool's 5 s connection timeout (503). Separately, `pnpm lint` failed only on the untracked `design/mockups/` files, which are owner mockups and not product code.

**Choice.** `pnpm test` passes `--test-concurrency=3` (what a 4-vCPU CI runner already defaults to). `biome.json` excludes `design` from linting.

**Consequences.** Full local runs take about 1–2 minutes longer (465–606 s observed). Mockups under `design/` are not linted; product code still is.

**Status.** Accepted by the owner 2026-12-10.

## D78 · Visual refresh to the approved mockups · 2026-12-11

**Context.** The owner approved a full set of clickable mockups in `design/mockups` on 2026-12-10 (cool gray and white, one deep blue accent, IBM Plex Sans, tables over cards) and on 2026-12-11 asked for the built UI, through Milestone 6, to move to that design, with performance and no memory leaks or critical UX issues, and for the UI/UX guide to describe the new design. They also asked that the brand icon not change. The approved `apps/web/DESIGN.md` values (navy and indigo, Inter, 40 px controls, a left navy panel) differ, so the change needs this decision.

**Choice (proposed).**
1. **Tokens.** The existing token names keep their roles with the mockup values (`--surface` `#fdfdfe`, `--surface-subtle` `#f5f5f7`, `--surface-muted` `#ededf0`, `--ink` `#1c1d22`, `--action` `#1f4fd1`, borders `#8b8e99` and `#e3e3e8`); new tokens add `--info`, `--action-ink`, `--scrim`, radius per nesting level (4, 6, 10 px), `--elevation-drag`, control sizes and the record and work measures. Feature code changes little because it already uses the semantic utilities.
2. **Brand.** The logo keeps its navy tile, blue mark, paper fold and 8 px corner through fixed `--logo-tile`, `--brand-mark` and `--brand-paper`; the mockups' "F" tile is not used.
3. **Type.** IBM Plex Sans 400/500/600 through `next/font/google`, which downloads the files at build time and serves them from the app with a size-adjusted fallback. No npm dependency is added, but `next build` needs network access to Google Fonts once per build.
4. **Controls.** One `--control-height`: 36 px from 768 px, 44 px on phones and on the screens before a workspace (the auth layout checks are unchanged).
5. **Layout.** Page measures 720 / 1200 / 1600 px; record pages put the facts in a 340 px rail beside the timeline from 1280 px (`RecordColumns`, `Fact`); Settings gets one page heading with the sections as tabs and their titles as `h2`; the sign-in panel moves to the right, one viewport tall and sticky, with a decorative capture of the real board from 1024 px.
6. **Components.** Buttons, badges (no border, 4 px), avatars (two initials), dialogs (20 px title, full-width sticky footer), tables (white header, `record-link`, owner as `Person`), segmented controls, empty states, board columns as the pipeline ledger, the timeline on a hairline.
7. **Kept from the current app, not the mockups.** The account menu stays in the header (D73), because the header is the one place reachable on phones without the drawer and the mockups' other header item, global search, is not built. Features the mockups show that are not built (global search, Dashboard, My tasks, Reports, Audit log, Erase workspace, the home metrics) are left out until their milestones (ui-ux §12: no placeholders). The "Each workspace's records stay separate" trust line on sign-in is left out as a claim the panel does not need.
8. **Fixed on the way.** Tailwind's theme defined no `xl` breakpoint, so every `xl:` class was dropped (the contacts Phone column, documented to show from 1280 px, never did); `--breakpoint-xl: 80rem` is added.

**Alternatives.** Keeping the approved palette and only re-spacing: not what the owner asked. A new token namespace matching the mockups' names (`--canvas`, `--line`): more churn in every feature file for no user-visible gain. Self-hosting the font files in the repository (`next/font/local`): builds offline, but adds about 300 KB of binaries to review; it remains the fallback if build machines have no network.

**Affected.** `apps/web` design system, primitives, shared components and the feature screens through M06; `apps/web/DESIGN.md`, ui-ux §4, ui-design.md. No API, contract, schema, permission or business rule.

**Status.** Proposed 2026-12-11 at the owner's request, applied for review.

## D79 · Sign-in opens a workspace; QA and slow-network fixes · 2026-12-11

**Context.** The owner reported (2026-12-11) that every sign-in showed the workspace screen: it should appear only when a newly registered user has no workspace, and signing in should otherwise go straight in. In the same session a manual QA pass and a throttled-network (Slow 4G) audit of the production build found 14 defects and 6 avoidable waits, and the owner asked for all of them to be fixed. This takes up D68 proposal P-4.

**Choice (proposed).**
1. **Sign-in lands in a workspace.** With no workspace: onboarding. With one or more: the one last opened by this user in this browser, otherwise the first one listed that is not awaiting erasure. If none can be opened, or the list cannot be read: `/workspaces`, which reports it. An invitation link still wins. This replaces D68 item 3 ("offers the choice among several"). `/workspaces` and the workspace switcher are unchanged.
2. **The last-used workspace is a per-browser preference** (local storage, keyed by user ID, holding only a workspace ID). It selects a link and grants nothing: it is used only if the ID is in the list the server just returned, and the workspace page authorizes again.
3. **URL state stays in the browser.** List filters, pages, tabs and the list/board switch change the URL through the History API, so they no longer wait for a server round trip. Revisited pages reuse the router's copy for 30 s (`staleTimes.dynamic`), the same window as the query cache.
4. **Unsaved input is confirmed before it is lost.** Escape, a click outside and the close button on a changed record form ask "Discard your changes?". The form's own Cancel button closes without asking.
5. **A finished checklist leaves the home page.** The owner reported that Home opened as "Get started with Folio", "Checking your workspace…", then turned into "Your workspace is set up". Once every step is done the panel is not shown and links to Leads, Deals, Contacts and Companies take its place. It appears only once a step is known to be unfinished, so it never flashes while loading. This replaces D74's "The panel stays on the page once complete".

**Tried and rejected.** Prefetching a list row only on pointer, focus or touch saved requests, but a click then waited a round trip before the loading skeleton showed (ui-ux §10 requires it at once). Visible rows are still prefetched.

**Alternatives.** A server-side default workspace (P-4 as written) follows the user across devices and is cleared with the membership, but needs a column, an API operation and a migration; it can replace item 2 later without changing item 1. Always opening the first workspace ignores which one the user works in.

**Trade-offs.** On a new device or after clearing storage, a user with several workspaces lands in the first and switches from the sidebar. A cached page can be up to 30 s old, as query data already could.

**Affected.** `apps/web` only. No API, contract, schema, permission or business rule.

**Status.** Proposed 2026-12-11 at the owner's request, applied for review.

## D80 · Earliest date for activities and expected close dates · 2026-12-11

**Context.** Manual QA found that an activity could be dated in the year 1000 and a deal expected to close in the year 1. BR-ENG-010 bounded only the future and BR-SAL-015 set no bound. The owner was asked for the earliest date and answered "use 1 January 2000".

**Choice.** An activity's time and a deal's expected close date are 1 January 2000 or later. The API refuses earlier values with 400; both forms say "Choose 1 January 2000 or later." and their date pickers start there. An activity's time is an instant, so the API accepts from the moment 1 January 2000 begins in the zone furthest ahead (1999-12-31T10:00:00Z), and the form holds the typed date to 1 January in the workspace's zone.

**Alternatives.** A database constraint: it would need a migration and would fail on any earlier value already stored. Judging the instant in the workspace's zone on the server: Engagement would have to read Tenancy's settings for a limit that only catches typing mistakes.

**Consequences.** Values already stored are kept and shown. Editing another field of such a record works; changing the date must meet the limit. A client of the API that sent earlier dates now gets 400.

**Affected.** BR-ENG-010, AC-ENG-004, BR-SAL-015, AC-SAL-012; `packages/contracts`; the quick log, activity edit and deal forms; the `logActivity`, `updateActivity`, `createDeal` and `updateDeal` descriptions. No schema or permission change.

**Status.** Accepted by the owner 2026-12-11 (the date); the implementation is in review.

## D81 · shadcn controls, mockup skeletons and a drag-and-drop library · 2026-12-11

**Context.** The owner asked (2026-12-11), with a screenshot of the Leads mockup's loading state: "update my all loading skeleton according mockup and replace the drag and drop using pkg instead native drag and drop and all input filed use shadcn. never use native html input. keep update frontend docs."

**Choice.**
1. **Controls.** shadcn components on the Radix primitives already installed (select, checkbox, radio group, popover), plus Input and Textarea. Dates use shadcn's calendar, which needs `react-day-picker` 9.14.0: a text box that accepts the typed value, with the calendar beside it.
2. **Drag and drop.** `@dnd-kit/core` 6.3.1 for the deals board. It adds touch dragging; arrow-key moves and the "Move to" menu are unchanged. A card held near the left or right edge scrolls the board, a column header takes a drop, a release outside the board or Escape moves nothing, and a second move is refused while the first is saving.
3. **Skeletons.** Every screen has its own placeholder with the same layout and fixed words as the loaded screen, as the mockups' loading states do (owner follow-up the same day: "make all skeleton match with exact component. not just block component", "keep it standard like salesforce or hubspot"). Each list and record page gets its own route skeleton; each list moves into a `(list)` route group so its skeleton does not stand in front of the record pages beside it.

**Alternatives.** `@hello-pangea/dnd` (heavier, built around reorderable lists rather than columns with their own rules); keeping native selects, which D38 allowed and the owner has now ruled out; writing a calendar by hand.

**Consequences.** Two new production dependencies. A native date or select picker is no longer offered on phones. Mockup features that are not built (global search, status counts, extra filters) stay out.

**Affected.** `apps/web` and the browser tests that drove the old controls. Replaces `apps/web/DESIGN.md`'s native-select rule. No API, schema, permission or business rule.

**Status.** Requested and the dependencies chosen 2026-12-11; applied for owner review.

## D82 · Tasks: C03 interpretations · 2026-12-11

**Context.** M06-C03 implements REQ-ENG-004 to 006. The specification leaves a few points open, and the owner's mockup (`design/mockups/tasks.html`) shows some things the specification places in later chores. The owner said the specification wins where the two disagree.

**Choice.**
1. **Edit rights follow visibility.** BR-ENG-014 lets "anyone with edit rights on the target" act on a task. In every owner's permission table (Customers, Leads, Sales) the update scope equals the read scope (Own, Scope, All), so whoever can see a task may edit, complete, cancel and reopen it. Anyone else gets 404, never 403, so a task's existence is not revealed.
2. **What `listTasks` may list.** Engagement cannot read other contexts' tables to filter by visibility, so a list is one of three things: the caller's own tasks (`assignee=me` or their own ID); the tasks on one record they can see (`targetType` with `targetId`; a hidden record is 404); or, for Owner and Admin, who see every record, any tasks. A Manager or Rep who names neither gets 400 with `details.assignee`. A task assigned to the caller is listed even when they can no longer see its record, with `targetName` null (AC-ENG-018).
3. **`priority` filter.** Added to `listTasks` for the mockup's "High" chip. The specification says only "filters". The addition is non-breaking.
4. **Left to the chores that own them.** The specification and the mockup show these, but this chore does not build them:
   - `reminders` on `createTask` and the dialog's Reminders section (M06-C04).
   - The `unassigned` filter and the Unassigned tab (M07-C04). Only onboarding tasks can be unassigned, and `assignee_membership_id` stays NOT NULL until M07-C04 adds `source`.
5. **Mockup details not built.**
   - The nav count badge: there is no count operation.
   - "Undo" in the toast: the shared toast has no action.
   - The assignee hint says "Only members you can assign are listed. They must be able to see the record." instead of the mockup's "Only members allowed to work on this record are listed." The list follows the caller's role (BR-ENG-013). Whether the assignee can see the record is checked by the server, which answers on the field.
   - Times show the zone as `Intl` names it for en-GB (for example "GMT-5"), as timelines already do.
6. **Audit of a combined edit.** One request that changes fields and the assignee writes `task.updated` and `task.reassigned`, one entry for each action.
7. **No status limit on edits.** No rule restricts editing a Completed or Cancelled task, so its fields can still be changed. Past due times are accepted on create: the task is then Overdue.
8. **Refusal wording.** `ASSIGNEE_NOT_ALLOWED` says why, in `details.assigneeMembershipId`:
   - "only yourself" for a Rep;
   - "members of your teams" for a Manager;
   - "an active member" for an inactive, unknown or foreign membership (the same words for all three, so nothing about another workspace is revealed);
   - "can't see this record".
   The caller can already see the record.
9. **Cross-context calls.**
   - Tenancy gains `memberActor` (an Active member's actor context, share-locked) so Engagement can ask an owner whether the assignee can see the record (BR-ENG-002).
   - Leads and Sales gain the `summaries` their specifications already list for Engagement (§H).
10. **AC-ENG-022 test level.** Overdue, Today and Upcoming are worked out in the browser on the workspace zone's calendar, not stored (BR-ENG-015). So AC-ENG-022 is proven by the browser test with a fixed clock (TC-ENG-008), not by TC-ENG-005 as the traceability matrix lists. Proposed amendment: add TC-ENG-008 to REQ-ENG-006 in the matrix.

**Alternatives.**
- For item 2: post-filter rows by visibility, which breaks paging; or copy owners into the tasks table, which duplicates data another context owns.
- For item 4: build the Unassigned tab now. It could only ever be empty.

**Consequences.** A Manager cannot list a team member's tasks across records in one call. Neither the UI nor an MVP requirement needs that. The Unassigned tab and reminders arrive with their chores.

**Affected.**
- `listTasks`, `createTask`, `getTask`, `updateTask`, `completeTask`, `cancelTask`, `reopenTask`.
- Tenancy `public.ts`; Leads and Sales `summaries`.
- Web: My Tasks, the Tasks panel and the task dialog.

No change to any business rule.

**Status.** Proposed 2026-12-11 with M06-C03, for owner review.

## D83 · 12-hour times, as in the mockups · 2026-12-11

**Context.** While reviewing My Tasks against `design/mockups/tasks.html`, the owner was asked whether to switch the app from 24-hour times ("16:00 GMT-5") to the mockups' 12-hour times ("4:00 PM EST"). The question noted that this changes every screen. The owner answered: "yes, use 12-hour times like the prototype" (2026-12-11).

**Choice.**
1. Every time of day in the web app is shown on the 12-hour clock with capital AM and PM. This covers timelines, tasks, My Tasks and deal history.
2. The zone is shown by its US English short name where one exists ("EST", "EDT"). Zones without one keep the offset form ("GMT+6").
3. Dates stay day-first ("9 Dec 2026"), as in the mockups.
4. The date-and-time field shows "2026-12-11 4:00 PM" and its calendar's time box "4:00 PM". Both still accept a 24-hour entry ("16:00"), which reads back on the 12-hour clock when the field is left. The value sent to the API is unchanged (an ISO instant).

**Alternatives.** Following the browser's locale: one team would then read different clocks. Keeping the British zone names ("GMT-5"): these differ from the mockups.

**Consequences.**
- Times read as in the mockups.
- Browser tests that compared 24-hour text are updated to the new form.
- No API, contract, schema, permission or business rule changes.

**Affected.** `apps/web`: `features/engagement/time.ts`, `components/shared/date-field.tsx`, deal history times, and `apps/web/DESIGN.md`.

**Status.** Requested by the owner 2026-12-11; applied for review.

## D84 · Autonomous delivery for M06 to M11 · 2026-12-12

**Context.** The owner asked the agent to finish the MVP without waiting for review after each chore: "now i am approving all task so don't need to wait my further approve", "when each task done then do commit logically and add dependencies if need" (2026-12-12). AGENTS.md otherwise requires a stop for human review after every chore and asks before commits and new dependencies.

**Choice.**
1. Every remaining chore is approved in advance. The owner reviews the whole product once, when all milestones are done.
2. The agent commits locally after each verified chore, grouped by purpose. It does not push.
3. The agent may add dependencies for a stated need, pinned and audited. Architecture-changing dependencies still need the owner.
4. The stop list stays: production and spending, push, destructive data changes, legal questions, architecture changes, and decisions the agent cannot resolve.
5. The rules are in [autonomous delivery](governance/autonomous-delivery.md).

**Alternatives.** Keeping the gate after each chore: slower, and the owner chose against it. Pushing automatically: not requested, and a push publishes the work.

**Consequences.**
- Chores may reach DONE without a separate owner review. The evidence says "approved in advance (D84)".
- Quality now rests on the agent's own checklists, reviews and the end-of-milestone browser check, so these are recorded in the review log.

**Affected.** AGENTS.md (execution contract), docs/progress.md status rules, docs/governance/session-handoff.md.

**Status.** Accepted by the owner 2026-12-12.

## D85 · Reminders: C04 interpretations · 2026-12-12

**Context.** M06-C04 implements REQ-ENG-007. The specification leaves a few points open, and two documents disagree.

**Choice.**
1. **Cancel reasons.** BR-ENG-019 names three reasons found at delivery (`task_finished`, `assignee_inactive`, `target_not_visible`), but §F requires a reason on every Cancelled reminder and BR-ENG-017 also cancels on a member's request and on reassignment. Two reasons are added: `member` and `reassigned`.
2. **Due-time changes.** WF-08 step 3 said a due-time change raises the reminder's generation. BR-ENG-017 says only rescheduling does, and it is the owning rule. A reminder keeps its own time when the due time changes; the email reads the due time when it is sent. WF-08 is corrected.
3. **Response of reminder commands.** `addReminder`, `rescheduleReminder` and `cancelReminder` return the task, `cancelReminder` with 200 instead of the 204 other deletions use. Every reminder command raises the task's version, and the next command needs it.
4. **Refusals.** A reminder that is no longer Scheduled: 409 `INVALID_TRANSITION`. More than five in `createTask`: 400, because nothing is stored yet. A sixth through `addReminder`: 409 `LIMIT_REACHED`.
5. **What a task shows.** `reminders` holds every Scheduled reminder and the most recent others, 20 at most, so a task with a long history stays small.
6. **Audit.** Each reminder has its own entries (`entityType` `reminder`), including one `reminder.cancelled` for each reminder that a completion, cancellation or reassignment cancels.
7. **Editing in the dialog.** One press of Save sends the field changes, then each reminder change. If one fails after others were saved, the dialog says "Some of your changes were saved" and shows the latest version. One combined command would be atomic, but the specification defines separate operations.

**Alternatives.** For item 3: 204 and a second read, one more request for each change. For item 5: every reminder ever made, unbounded.

**Consequences.** Reminders are stored and shown from this chore. Nothing sends them until M07-C02.

**Affected.** Engagement API, contract, `reminders` table, the task dialog and details; [WF-08](workflows/engagement-lifecycle.md).

**Status.** Accepted under the standing approval (D84) 2026-12-12.

## D86 · Background processing: C01 interpretations · 2026-12-12

**Context.** M07-C01 implements REQ-PLT-010: the outbox relay, consumers, failure records, reconciliation and replay. The specification leaves the points below open.

**Choice.**
1. **Worker entry point.** `apps/worker` starts the API's modules, without HTTP, through one exported entry (`@folio/api/worker`). This is the "bounded workspace entry point" of the [architecture](architecture.md#module-boundaries). Each handler stays in the code of the context that owns it. The architecture check allows this one import and refuses every other.
2. **Job IDs** are `<eventId>.<handler>`. The specification wrote `:`, which BullMQ refuses.
3. **Global events** (Identity's, without a workspace) run under a setting of their own, `app.event_id`, which reaches that one event's rows only.
4. **The relay role** `folio_relay` reads events of every workspace, but not their payload, and changes the publishing state only. It is created by `infrastructure/postgres/relay-role.sql`: automatically on a new volume, by hand or by `deploy.sh` on an existing one.
5. **Failures keep codes, not messages**, in the failure table, the logs and Redis, because an error message can carry personal data.
6. **A refused job** (unknown event, wrong workspace, unknown handler) fails at once, is logged, and writes no failure row: no handler failed, and repeating it cannot help.
7. **Health.** The worker answers `/health/live` and `/health/ready` on port 3002 (loopback by default). Ready means that the relay finished a round in the last 30 seconds and that PostgreSQL and Redis answer.
8. **Replay while Redis is away** clears the failure and reports `deferred`; reconciliation queues the event.
9. **New dependency:** `bullmq` 6.7.13 (MIT), the queue chosen in D07. `pnpm audit --audit-level high` reports nothing for it. Its optional native helper is not built; the JavaScript version is used.

**Alternatives.** For item 1: a shared package holding every context's services, which would move domain code out of its owner; or copies of the logic in the worker. For item 3: letting the application read every global event.

**Trade-offs.** The worker loads all modules, so it uses more memory than a minimal one (57 MiB idle in the rehearsal). Reconciliation runs one query per handler every 5 minutes.

**Affected.** `apps/api/src/platform`, `apps/api/src/worker.ts`, `apps/worker`, migrations 0027 and 0028, Compose files, [platform specification §2 and §7](modules/platform/specification.md), [deployment](architecture/deployment.md).

**Status.** Accepted under the standing approval (D84) 2026-12-12.

## D87 · Reminder delivery: C02 interpretations · 2026-12-12

**Context.** M07-C02 implements REQ-ENG-008. The specification leaves the points below open.

**Choice.**
1. **Finding overdue reminders.** Reconciliation looks in every workspace, but RLS confines the application to one, and the relay role may not read business tables (AC-PLT-023). A database setting used only by this job shows Scheduled reminders that are due, read-only.
2. **Attempts** are counted on the reminder, five for each generation. Losing the queue job does not start the count again. A database failure before sending is not an attempt.
3. **Scheduling never delays the member.** The response does not wait for Redis. If queuing fails, reconciliation sends the reminder 2 to 7 minutes late.
4. **The link** opens My Tasks. There is no page for a single task.
5. **Changes during a send stand.** No lock is held while the provider works. A reminder cancelled or moved in that moment keeps the member's change, although one email has gone out.
6. **A workspace waiting for erasure** sends nothing, and its reminders stay Scheduled. If the request is withdrawn, overdue ones are sent late. `[OPEN]` Confirm with M11, when erasure requests exist.
7. **Automatic cancellation** is audited as a system action and does not raise the task's version, so an open edit dialog is not refused.
8. **Late reminders are always sent,** however late, as AC-ENG-030 requires.

**Alternatives.** For item 1: giving the relay role access to reminders, which breaks its limit; or a job list kept only in Redis, which can be lost.

**Affected.** Engagement `reminder-delivery.ts`, Tenancy `deliveryAddress`, migration 0029, [platform specification §2](modules/platform/specification.md).

**Status.** Accepted under the standing approval (D84) 2026-12-12.

## D88 · Email: C03 interpretations · 2026-12-12

**Context.** M07-C03 implements REQ-PLT-011 and REQ-IDN-013. The email provider (D11) is the owner's choice and is not made yet.

**Choice.**
1. **One SMTP adapter.** Every common provider accepts SMTP, so only the settings depend on D11: host, port, login and sender address. Production needs a login and an encrypted connection with a trusted certificate. The worker holds the login; the API does not.
2. **Where no provider is set.** In production the worker refuses to start with the local catcher (AC-PLT-024), and the API answers 503 to sign-up and recovery, as before, instead of promising an email nobody sends.
3. **Sign-up does not wait for email.** Registration answers 201 once the account and its event are saved. Before, it answered 503 when the mail catcher was away. The email is retried, and a member can still ask again.
4. **A new link ends earlier ones** of the same kind (D26). They are marked expired, not used, so the records still say which link somebody used.
5. **Email bodies** are built from paragraphs and links. Every variable is escaped, and only web addresses can be links.
6. **Global events.** The application may add an event without a workspace only for Identity, and cannot read it back.
7. **Repeated sends** carry the same message ID. SMTP providers may ignore it, so a duplicate stays possible (D07).
8. **New dependency:** `nodemailer` 10.6.6 (MIT-0, no dependencies of its own), because Node has no SMTP client. `@types/nodemailer` 8.0.2 for development. `pnpm audit --audit-level high` reports nothing for either.

**Alternatives.** A provider's own HTTP API: better duplicate handling and bounce reports, but it cannot be written before D11 and ties the code to one company. It can replace the adapter later without touching its callers.

**Trade-offs.** The worker must run for any email to leave, also in local development. When a provider refuses an address for good, the send is still tried five times.

**Affected.** `apps/api/src/platform/{mail,mail-content,outbox}.ts`, `auth/identity-mail.ts`, `tenancy/invitation-mail.ts`, `packages/config`, migration 0030, staging files, [platform specification §8](modules/platform/specification.md).

**Status.** Accepted under the standing approval (D84) 2026-12-12. D11 still needs the owner's choice of provider.

## D89 · Onboarding tasks and replay: C04 interpretations · 2026-12-12

**Context.** M07-C04 implements REQ-ENG-009 and the operator's replay command. The specification leaves the points below open.

**Choice.**
1. **A task may have no assignee** in the API, for onboarding tasks only. This is a breaking change for `assigneeMembershipId` and `assigneeName`. The web app is the only client and changes with it, so there is no second API version.
2. **Who sees an unassigned task:** Owner and Admin only. A Manager who can see the deal does not see the task in its Tasks panel.
3. **No reminders before somebody is assigned.** There is nobody to email. The title, due date and priority can be edited.
4. **The close time** comes from the deal's history, not from the deal, because a reopen clears it there.
5. **A finished onboarding task stays finished.** Winning the deal again creates nothing.
6. **Where they are assigned:** an Unassigned tab in My Tasks.
7. **The command** runs in the worker's container: `events-command.js list` and `replay <event-id> <handler>`. It prints IDs and error codes, never event contents.

**Alternatives.** For item 1: a separate list with its own response type, which avoids the break but describes one task in two ways. For item 2: also showing them to Managers, which BR-ENG-021 does not allow.

**Trade-offs.** The contract check in CI fails on the first push that contains item 1, and passes after that.

**Affected.** Engagement `onboarding.ts` and `tasks.ts`, Sales `public.ts`, migration 0031, My Tasks, [engagement specification](modules/engagement/specification.md), [staging runbook](../infrastructure/staging/README.md).

**Status.** Accepted under the standing approval (D84) 2026-12-12.

## D90 · Daily purges: C05 interpretations · 2026-12-12

**Context.** M07-C05 implements REQ-PLT-012. The periods were settled in D35. The points below were open.

**Choice.**
1. **Who deletes.** Identity and the request keys use the application role. Events and markers use the relay role, which already works on those tables across workspaces; the application still cannot delete an event.
2. **The database enforces the periods** for request keys, events and markers through its access policies, so a mistake in the job cannot remove a young row.
3. **A marker stays as long as its event.** The specification says 30 days. An event that waits for an operator can be older; without its markers, a handler that had finished would run again.
4. **A session goes only after the one it replaced.** If clocks put them in the wrong order, the later one waits a day.
5. **A missed run is made up.** If the worker is away at 03:00 UTC, the purge runs when it returns.
6. **No audit entry** for a purge: no business data changes. The log has names and counts.

**Alternatives.** For item 1: a third database role for the purge, which adds a password to manage for little gain; or a privileged database function, which D31 avoids.

**Affected.** `platform/purges.ts`, `platform/queues.ts`, `auth/purge.ts`, migration 0032, [platform specification §2 and §9](modules/platform/specification.md), [identity specification](modules/identity/specification.md).

**Status.** Accepted under the standing approval (D84) 2026-12-12.

## D91 · Filters: M08-C01 interpretations · 2026-12-12

**Context.** M08-C01 implements REQ-ANL-001, 002 and 007. The specification leaves the points below open. The report definitions of D05, which the plan asks to confirm before M08, are used as accepted in D64.

**Choice.**
1. **Paging.** A query also accepts `page` and `q`, and its answer includes `total`, as the lists already do (D57, D61). The cursor remains for clients that read everything.
2. **Comparing text.** `eq` ignores case. A phone number also ignores spaces and punctuation.
3. **A date on a timestamp field** (`createdAt gte 2026-01-01`) means that whole day in the workspace's time zone.
4. **A company or member the viewer cannot see** matches nothing and raises no error. The builder keeps it as "Unavailable company" or "Another member".
5. **Depth** counts groups, including the outermost one. The contract describes the three levels one by one instead of recursively.
6. **Archived stages** can still be filtered by, marked "(archived)". What the per-stage reports do with them stays open until M08-C04 (D50).
7. **429** is not documented for these operations yet, because the general rate limit arrives in M09.
8. **In the web app** a filter from the builder replaces the list's quick filters. The builder starts from the quick filters in use. Search, sort and the archived switch keep working beside it.
9. **The filter lives in the address** as JSON, at most 6,000 characters when encoded. Servers and proxies refuse much longer addresses.
10. **The board** keeps its own pipeline and owner choices and has no filter builder.

**Alternatives.** For item 8: combining the quick filters with the builder's filter, which can need a fourth level and shows one filter in two places. For item 9: saving filters on the server under a short link, which is a saved-views feature and outside the MVP.

**Trade-offs.** A filter with many values can be too long for a link; the builder says so. A filtered deal list cannot be sorted by its last change, which no column offers.

**Affected.** `packages/contracts/src/analytics.ts`, `platform/query.ts`, `fields.ts` and `queries.ts` in Leads, Customers and Sales, the Analytics context, `apps/web/features/analytics`, [analytics specification](modules/analytics/specification.md).

**Status.** Accepted under the standing approval (D84) 2026-12-12.

## D92 · Global search: M08-C02 interpretations · 2026-12-12

**Context.** M08-C02 implements REQ-ANL-003. The specification leaves the points below open.

**Choice.**
1. **What is searched.** The same fields as each list's own search: leads by name, company name and email; contacts by name and email; companies by name and domain; deals by title. Phone numbers are not searched.
2. **What a result shows:** a title and one line that tells it apart (company name, email, domain or a deal's stage).
3. **Converted leads** are active records, so they are found.
4. **The four searches run one after the other** on the server, so one person typing holds one database connection. M08-C04 measures them on large data.
5. **The shortcut is Ctrl+K** (⌘K on a Mac), not the `/` in the mockup. A single-letter shortcut fails WCAG 2.1.4 unless it can be turned off.
6. **A kind without matches is left out** of the results. The mockup shows "No leads match" for each.
7. **The search says** that at most 10 of each kind are listed. It never says whether there are more.

**Alternatives.** For item 4: four searches at once, which is faster for one person but takes four connections for each pause in typing.

**Affected.** `search()` in Leads, Contacts, Companies and Deals, `platform/query.ts`, the Analytics context, `apps/web/features/analytics/global-search.tsx`, the app header.

**Status.** Accepted under the standing approval (D84) 2026-12-12.

## D93 · Dashboard: M08-C03 interpretations · 2026-12-12

**Context.** M08-C03 implements REQ-ANL-004 with the report definitions accepted in D05 and D64. The specification leaves the points below open.

**Choice.**
1. **`from` and `to` are both included.** 1 to 31 March is the whole of March in the workspace's time zone. 366 days covers a leap year.
2. **Lead conversion ignores the pipeline**, because a lead has none. The dashboard says "all pipelines" beside it when a pipeline is chosen.
3. **The owner filter** accepts any member of the workspace for Owner and Admin, also one who was deactivated, because their records still count. For anybody else, and for an ID that is not a member, the answer is 403.
4. **Rounding.** Money to 2 decimals after adding exactly, shares to 4 decimals, the sales cycle to 0.1 day.
5. **The limit of 30 reports a minute** is shared by all reports of a member. A dashboard visit uses two. If Redis is down, reports stay open: they show nothing the member cannot see elsewhere.
6. **The stage chart needs the funnel**, so `getFunnel` is built in this chore. M08-C04 keeps the Reports page, stage duration and the benchmarks. With "All pipelines" chosen, the chart shows the first pipeline and names it.
7. **An archived stage** is in the funnel only while an open deal is still in it. That can happen when an archived deal is restored.
8. **Who sees the dashboard:** every role, each with their own scope. The role matrix has no separate right for reports.
9. **No chart library.** The chart is bars of one colour, drawn with the page's own styles.
10. **"No deals yet"** depends on all the deals a member can see, not on the period or filters chosen.

**Alternatives.** For item 1: an excluded end date, which is common in interfaces between programs but reads wrongly in a link. For item 6: waiting for M08-C04 and shipping a dashboard without a chart.

**Trade-offs.** A member who changes the period more than about 15 times in a minute has to wait. Figures of a choice made in the last 30 seconds are shown again without asking.

**Affected.** `packages/contracts/src/reports.ts`, `reports.ts` in Sales and Leads, `reportScope` in Tenancy, the Analytics context, `apps/web/features/reports`, the navigation.

**Status.** Accepted under the standing approval (D84) 2026-12-12.

## D94 · Stage duration, archived stages and search indexes: M08-C04 · 2026-12-12

**Context.** M08-C04 implements REQ-ANL-006 and the Reports page, and measures the queries of M08 (TC-ANL-006). D50 left open how reports per stage show archived stages.

**Choice.**
1. **Archived stages** are listed in stage duration, marked "(archived)", only when they have visits in the period. This is the funnel's rule (D93, item 7), and it closes the open item of D50.
2. **Only Open stages** are listed. Being won or lost ends a visit; a closed deal is not waiting anywhere.
3. **"Still in stage"** is reported beside the number of visits, as in the approved mockup, because an unfinished visit makes the average look shorter than it will be.
4. **Hours are rounded** to 2 decimals. The page shows hours below two days and days above.
5. **The funnel has no period**, so its tab does not offer one. Both tabs show one pipeline, the first unless another is chosen.
6. **An entry that carries an earlier time than the one before it** (two changes racing) gives a visit of no length, never a negative one.
7. **No search index is added.** With 100,000 records in a workspace (30,000 leads, contacts and deals, 10,000 companies), every list, filter, search and report answered under 300 ms at the 95th percentile. Trigram indexes were tried and PostgreSQL never used them: under row-level security it may not apply a text match before the workspace check.
8. **The four searches stay one after the other** (D92): together they took at most 268 ms at the 95th percentile.

**Alternatives.** For item 1: leave archived stages out, which would hide real history without saying so. For item 7: declare the text match safe for row-level security, or search through a function that bypasses it. Either weakens tenant isolation to gain speed that the target does not need.

**Trade-offs.** Search time grows with the workspace. At three times the target, an Owner's search took 0.5 to 0.9 s at the 95th percentile. Managers and Reps search fewer records and stay faster. If a customer outgrows the target, search needs a design of its own.

**Affected.** `stageDurations` in Sales, `getStageDuration`, the Reports page, `apps/api/benchmarks/analytics.mjs`.

**Status.** Accepted under the standing approval (D84) 2026-12-12.

## D95 · Audit log page, general request limit and script policy: M09-C01 · 2026-12-12

**Context.** M09-C01 builds the audit log (REQ-AUD-004) and reviews security. The review found two controls that [security](security.md#input-and-output) asks for and the code did not have: the general limit on API requests covered only `/auth/me`, and the web app sent no script policy.

**Choice.**
1. **The audit route lives in Tenancy**, which holds the permission check and the members' names. Audit keeps the table and the query and sits below Tenancy, so it cannot check either itself.
2. **`from` and `to` are both included**, as in reports (D93, item 1). The specification had said the end day is left out.
3. **`entityId` needs `entityType`**, because the index for a record's history starts with the type.
4. **The actor carries their current name** and whether they are deactivated. Names of records are not returned: the page shows one only when the entry or a list the page already loads holds it.
5. **No index on the actor.** The list with 1 million entries is measured in M09-C04.
6. **The general limit is 300 requests a minute for each user**, over all their sessions and workspaces, not the 120 first written down. Measured on the built app: a full page load makes 6 to 9 requests, opening a record 3 or 4, changing a list 1. At 120, opening 15 to 20 records in new tabs would lock a person out. `API_RATE_LIMIT_PER_MINUTE` changes it without a release.
7. **The limit is checked where a session is recognized**, so a new route cannot forget it. Requests that end in 403 or 404 count too.
8. **Without Redis, limits that do not fail closed count inside the API process.** Before, they were off during an outage.
9. **The script policy uses a nonce per page.** Only scripts of the page itself run. Every page is therefore rendered per request; the sign-in pages were built ahead of time before.
10. **Inline styles stay allowed.** The overlay code adds style elements that cannot carry a nonce. Injected styles can change how a page looks but cannot run code.

**Alternatives.** For item 6: keep 120, which risks blocking normal work to stop a load that the API handles easily. For item 9: hashes of the scripts, which the framework does not offer for its changing inline data.

**Trade-offs.** A script can read up to 300 pages a minute with a stolen session. The limit protects the server; what a session may read is decided by role and scope. Rendering sign-in pages per request costs a little server time.

**Affected.** Audit `list.ts`; Tenancy `audit-log.ts` and `audit-controller.ts`; Identity `access.ts`; Platform `rate-limit.ts`; every workspace operation, which now documents 429; `apps/web/proxy.ts`, `next.config.ts` and the root layout; the staging Caddyfile; `apps/web/features/audit`.

**Status.** Accepted under the standing approval (D84) 2026-12-12. Item 6 changes an approved starting value and is listed for the owner's final review.

## D96 · Logs, metrics, traces and alert rules: M09-C02 · 2026-12-12

**Context.** The [observability standard](standards/observability.md) (D39) fixes what is recorded and what never is. M09-C02 builds it. Where the numbers go waits for hosting (D08).

**Choice.**
1. **Dependencies.** `pino` writes log lines without holding up requests. `@prometheus-io/client` keeps the metrics; it is the Prometheus project's successor of `prom-client`, which is deprecated. `@opentelemetry/api`, `sdk-trace`, `resources`, `context-async-hooks` and `exporter-trace-otlp-http` send traces. The API is also named in `packages/database`, so that one copy of Drizzle is installed.
2. **The logger decides what is written**, not the caller: an allowlist of fields, and values that look like identifiers or codes. Errors are logged by code. Their text can quote customer data, so it is shown only on a developer's machine.
3. **Spans are written by hand** around requests, transactions, statements, events and jobs. The ready-made instrumentation records full addresses and SQL, which the standard forbids.
4. **Nothing of tracing is loaded without a collector.** An unreachable one costs spans, never a request.
5. **The worker's metrics are on its health port**; the API has a separate port (9464). A taken port is reported and stops nothing.
6. **A defect answers 500 in the standard envelope**, with the request ID. Before, it was the framework's own format. An unknown path answers 404 the same way.
7. **A stopped worker raises "Outbox stuck"** too. Only the worker can read the outbox, so without it there is no age to measure.
8. **"Auth abuse" also needs more than 20 failures in 10 minutes.** In a new installation ten times almost nothing is one typing mistake.
9. **Health probes are measured but not logged.**

**Alternatives.** For item 3: the ready-made packages with the fields removed afterwards, which fails open when a package adds a field. For item 5: one port for both, behind a rule in the proxy; a mistake there would publish the numbers.

**Trade-offs.** A hand-written span covers only what was thought of. Without the error's text, a rare defect may need to be repeated on a developer's machine to be understood.

**Open.** Where Prometheus runs, who is alerted and through which channel (D08). The disk, certificate and backup rules wait for the host's exporter and the backup job (M10), the erasure rule for M11, the runbooks for M10.

**Affected.** Platform (`log`, `metrics`, `gauges`, `observe`, `tracing`, `trace-export`, `request-context`), `packages/database/src/pool.ts`, `main.ts`, `worker.ts`, the staging compose file and Caddyfile, `infrastructure/monitoring`.

**Status.** Accepted under the standing approval (D84) 2026-12-12.

## D97 · Surviving and ending cleanly when a service drops out: M09-C03 · 2026-12-12

**Context.** The failure tests of M09-C03 cut PostgreSQL and Redis while 12 clients work, and stop processes at bad moments. They found faults that only show then.

**Choice.**
1. **Platform's database package takes and returns the connection of every transaction itself.** Drizzle 0.45.4 sends `BEGIN` outside its `try … finally`. A connection lost at that moment never returned to the pool. With the default pool of 5, five such moments would have stopped the API until a restart.
2. **A connection lost inside a transaction ends that transaction, not the process.** It is logged.
3. **A stopping worker waits 15 seconds for running work**, then cuts its Redis connections. The staging container is given 30 seconds. An interrupted job runs again elsewhere, and handlers are safe to repeat.
4. **A queue that cannot say goodbye to Redis is disconnected**, and nothing reconnects after a stop.
5. **An outage of PostgreSQL always answers 503** with the cause in the log; two user lookups had answered 500.
6. **Gauges that describe one thing take one reading**, so one scrape cannot contradict itself.
7. **List filters keep the Owner filter's place until the role is known**, and are narrow enough for one row at 1280 px.

**Alternatives.** For item 1: a patched Drizzle, which must be repeated with every upgrade. For item 3: no limit, where the platform kills the process; or a forced stop at once, which repeats more work.

**Trade-offs.** A job longer than 15 seconds is interrupted by a deployment and starts again. On a first page load a Rep sees the place of a filter that then goes away.

**Affected.** `packages/database/src/pool.ts`; Platform `runtime`, `queues`, `gauges`, `database`, `relay`, `log`; Identity `directory`, `http`, `sessions`, `registration`; the lists and shared page header in `apps/web`.

**Status.** Accepted under the standing approval (D84) 2026-12-12.

## D98 · Sign in and registration follow the owner's reference design · 2026-12-12

**Context.** The owner judged the sign-in and registration screens poor and supplied a picture to follow exactly.

**Choice.**
1. The two screens use a two-part card (`AuthCard`) as drawn, without its shadow. Other screens before a workspace are unchanged.
2. Parts of the picture that Folio does not have were removed on the owner's answer: social sign-in, "keep me signed in", the terms and privacy line, a three-part password rule (the rule stays 12 to 128 characters) and "Automate follow-ups", now "Set follow-up reminders".
3. Registration no longer asks to confirm the password, as the picture shows one field. The visibility button and password reset cover a mistyped one. Reset still asks twice.

**Alternatives.** Keeping the confirmation field, against the picture. Building social sign-in, which widens the MVP.

**Trade-offs.** These two screens have their own face and colours. The illustrations are raster crops of the picture and can look soft on dense screens; the owner's right to use them, and original artwork, are not confirmed [OPEN].

**Affected.** `apps/web` login and register pages, `features/auth`, `FormField` and `PasswordInput` (optional icon); auth tests; `docs/ui-ux.md` §7, `apps/web/DESIGN.md`.

**Status.** Approved by the owner 2026-12-12.

## D99 · The other screens before a workspace, and setup steps · 2026-12-12

**Context.** After D98 the owner asked for the other pages to follow the same design, as mocked up in `design/mockups/v2/onboarding.html`.

**Choice.**
1. `AuthLayout` is the logo above one card, in the face and colours of sign in. The brand panel and its board capture are gone.
2. A user's first workspace is followed by steps for sales stages (BR-SAL-022 template, stages renamed or removed), invitations and one lead, then a summary. Each can be skipped. Another workspace opens straight away.
3. The steps use the existing create operations; no API, schema or permission change.

**Left as before.** Currency is still offered, not preselected, because it locks with the first deal. An invited person still signs in or registers first: the preview needs a session. Screen wording is unchanged where it was already accurate.

**Trade-offs.** A reload during the steps drops the remaining ones; the Home page still lists them.

**Affected.** `apps/web` (`features/auth`, `features/setup`, onboarding and public pages), browser tests, `docs/ui-ux.md` §7, `apps/web/DESIGN.md`, WF-01 step 5.

**Status.** Requested by the owner 2026-12-12; awaiting review.

## D100 · Tuning by measurement, and what was left alone: M09-C04 · 2026-12-12

**Context.** The requirements ask for 100 concurrent users and 100,000 records in a workspace, with standard calls under 300 ms at the 95th percentile. The specifications add targets of their own. All were proposals until measured.

**Choice.**
1. **The representative load** is 100 people with one action every 5 seconds each, about 25 requests a second, half of them in one full-size workspace. Reading makes three quarters of the actions. The mix is an assumption [OPEN until there are real users].
2. **The audit log is read in exactly the order of its index** (`DESC NULLS LAST`). Before, PostgreSQL sorted the whole log for each page: 1.7 s with 1 million entries, now 0.04 s. No migration.
3. **The context of a unit of work is set in one statement**, not one for each value.
4. **The pool stays at 5 connections for each service.** Ten changed nothing at the representative load. They helped only at four times that load, where both missed the target, and each costs memory on a small server. `DB_POOL_MAX` can be raised without a release.
5. **No index on the audit log's actor.** A member without any entry is the worst case and takes 0.12 s.
6. **Search is not tuned further.** It is at its limit for an Owner of a full-size workspace (0.22 to 0.31 s). Indexes were tried in D94 and were not used.

**Alternatives.** For item 2: a new index in the other direction, which every change would pay for. For item 4: 10 connections.

**Trade-offs.** One process answers about 60 requests a second within the target on the measured laptop, twice the representative load. At 90 to 100 a second requests wait for one another.

**Open.** All numbers are from a laptop that also ran the database, the load and other programs. They are measured again on the chosen server (D08). The 2 ms targets for the unit of work and the audit entry cannot be judged here, because one trip to PostgreSQL already takes 1.7 ms at the 95th percentile.

**Affected.** Audit `list.ts`; Platform `database.ts`; `apps/api/benchmarks`.

**Status.** Accepted under the standing approval (D84) 2026-12-12.

## D101 · Joining straight from the invitation link · 2026-12-14

**Context.** An invited person with no account only saw "Sign in to see your invitation", then had to register, verify and open the link again. The owner asked for the invitation on the first click and chose joining from the link.

**Choice.**
1. The preview answers anyone holding the link, with the invited address and whether it has a verified account.
2. With no verified account, `joinInvitation` creates one and the membership in one transaction. The link is the proof of the address, so no verification email follows. A registration nobody verified is replaced, password and name included. A verified account is never changed.
3. The client then signs in with the ordinary login.

**Alternatives.** Showing details only and keeping registration and verification.

**Trade-offs.** Whoever holds a forwarded link sees the workspace, inviter, role and invited address, and can create the account first if the address has none. The link is single-use, expires after 7 days and can be revoked.

**Limits.** Without a session: 20 per link and 100 per client address per 15 minutes, failing closed. Behind the web proxy the address is shared unless trusted proxies are set (D23).

**Affected.** Tenancy `invitations` and its controller; Identity `invited-accounts`; OpenAPI; `apps/web` invitation page and proxy routes; BR-TEN-016, REQ-TEN-007.

**Status.** Approved by the owner 2026-12-14.

## D102 · Self-hosted release stack in Docker · 2026-12-18

**Context.** The owner will deploy Folio themselves and asked for a release that runs locally and stays in Docker. The staging files are tied to one Azure VM (D48) and need images built and tagged by `deploy.sh`.

**Choice.**
1. `infrastructure/release/` holds one Compose stack for any Docker host: PostgreSQL, Redis, a migration job, API, worker, web and Caddy. It builds the existing images from `infrastructure/docker/Dockerfile`. `docker compose up -d --build --wait` builds, migrates and starts everything. The apps start only after the migrations succeed.
2. `init-env.mjs` writes `.env` with random secrets. Without arguments it targets `https://localhost` (Caddy's internal CA) and adds `compose.local.yaml`, a Mailpit mail catcher with STARTTLS and a login, so the production images run unchanged locally (production refuses the mailpit transport). With `--domain` it targets a server with automatic certificates and leaves the SMTP lines empty, so Compose refuses to start until they are filled in. It never overwrites an existing `.env` without `--force`.
3. `backup.sh` takes a verified custom-format dump with 30-day retention and optional age encryption. `restore.sh` stops the apps, takes a safety backup, restores in one transaction, migrates and restarts.
4. HSTS is sent with `max-age=0` until the owner sets `FOLIO_HSTS` after HTTPS works on the real domain.

**Alternatives.** Reusing the staging Compose file with a wrapper script (it requires pre-tagged images and a 1 GiB layout). A development-mode worker for local email (it would not be the production image's behaviour).

**Trade-offs.** Images are built on the target host unless the owner moves them with `docker save` or a registry. Off-site copies of backups, the alert channel and a Prometheus container are left to the owner. One server means brief interruptions on release.

**Affected.** `infrastructure/release/*`, `.gitignore`, `.dockerignore`, README.

**Status.** Accepted under the standing approval (D84) 2026-12-18. Hosting (D08) is now the owner's own choice of Docker host.

## D103 · Demo data loaded through the API · 2026-12-18

**Context.** M10-C03 asks for fictional demo data with a working walkthrough. The owner deploys the Docker release stack (D102) and asked for the demo data.

**Choice.**
1. `infrastructure/release/demo-data.mjs` creates the demo workspace "Fernhill & Wren" through the public API, so every record passes the same validation, permissions, audit, history, outbox and background jobs as one made by hand. It has no dependencies and runs inside the stack with `docker compose run --rm demo`.
2. The demo Owner is created verified by a new operator command, `create-demo-account`. It is the same code path as `create-smoke-account` (D48) and reads `DEMO_NAME`, `DEMO_EMAIL` and `DEMO_PASSWORD` from the environment only.
3. Teammates (one Manager, two Reps) are invited and join through the ordinary invitation links (D101). The loader reads the links from the local mail catcher only. With a real email provider it sends no invitations, because they would go to invented addresses, and the Owner holds every record.
4. Every name, address, email domain (`.example`, reserved) and phone number (the Ofcom drama range 020 7946 0xxx) is invented. No reminders are created, because they send email.
5. The loader stops without changes when the Owner already has the demo workspace.

**Alternatives.** A SQL seed with back-dated rows, which would bypass the owning contexts' rules, audit and outbox. An operator command that adds members without an invitation, which would be a new way into a workspace (a tenancy change).

**Trade-offs.** Records are created at load time. Activity times and due dates are spread over weeks, but created and closed dates are today, so the average sales cycle and stage durations read 0 days. A run that fails part-way leaves a partial workspace; the remedy on a demo-only stack is fresh volumes.

**Affected.** `apps/api/src/auth/operator-command.ts` and its test; `infrastructure/release/` (`demo-data.mjs`, `compose.yaml`, `compose.local.yaml`, `init-env.mjs`, README); README.

**Status.** Accepted under the standing approval (D84) 2026-12-18.

## D104 · W1 to W4 are built before the real-customer release · 2026-12-20

**Context.** The plan (D24, D41) releases the MVP, then adds M11 (erasure) before real customers, then builds waves W1 to W4 one at a time. On 2026-12-20 the owner instructed that data in and out, communication, acquisition, automation and selling are all needed for the real-customer release, and asked for a design session with a clean, scalable architecture and proper design patterns and principles.

**Choice.**
1. The target for the real-customer release becomes M10, M11 and W1 to W4. Build order stays W1, W2, W3, W4.
2. Each module in the waves is raised from a charter (D15) to a full specification, one session per module group, each stopping for owner approval ([architecture](architecture/post-mvp-architecture.md) §11).
3. The "Outside the product boundary" list and every item after W4 (billing, invoices, payments, support, mobile, Advanced) are unchanged.
4. Whether a wave is released to customers when it finishes, or only after W4, stays open until the first wave is specified.

**Alternatives.** Real customers after M11, then waves in the field (the previous plan, and the recommendation given to the owner on 2026-12-20). Releasing after W1 only.

**Trade-offs.** A long period with no customer feedback and several extra-large items (custom fields, email sync, automation). Mitigated by spikes before commitments and one reviewed specification per session.

**Affected.** [scope](product/scope.md) (roadmap and entry conditions), [design program](planning/design-program.md) (new Phase 9), [post-MVP charters](modules/post-mvp-charters.md). Nothing is applied to the approved documents until this decision is accepted.

**Status.** Accepted by the owner 2026-12-20 (D115). Item 4 (release per wave or after W4) stays open.

## D105 · Principal kinds: member, system, integration, automation · 2026-12-20

**Context.** Audit already distinguishes `MEMBER` and `SYSTEM` actors. Integrations (API keys, connections, form intake) and automation rules will create and change records. Treating them as a member, or as an unlabelled system, would hide who acted and could exceed anyone's permissions.

**Choice.** Every command runs as one of four principal kinds, each with a workspace, an identifier and a **permission ceiling**: `MEMBER` (a person, today's rules), `SYSTEM` (named platform jobs, today's rules), `INTEGRATION` (a connection or API key, ceiling set by its scopes), `AUTOMATION` (a rule, ceiling set by its author, D111). The request pipeline resolves the principal; Audit records its kind and identifier; events carry `actorKind`. Owners authorize on the principal's ceiling exactly as they do on a role today.

**Alternatives.** A service account per integration modelled as a pseudo-member (pollutes member lists, seats and role logic); one generic system actor (no accountability).

**Trade-offs.** A change to the actor context, the audit shape and the event envelope, applied in session S1, with migrations that only add (expand then contract).

**Affected.** Tenancy actor context and pipeline, Audit actor union, event envelope, threat model.

**Status.** Accepted by the owner 2026-12-20 (D115). Applied to Tenancy and Audit through session S1.

## D106 · Participant registry for operations that span modules · 2026-12-20

**Context.** Merge, bulk reassignment, import, timeline composition, routing and erasure all need modules above the orchestrator to take part. Erasure already solves this with purgers that register at start-up. The module registry otherwise allows only three cross-module writes in one transaction (conversion and currency lock).

**Choice.** Generalize the purger registration into a **participant registry** with kinds `purge`, `merge`, `reassign`, `import`, `timeline-source` and `assignment-policy`. The lower module defines the interface; higher modules register implementations at start-up, so dependencies still point only downward. Import, merge and reassignment calls join the orchestrator's unit of work in bounded batches; they are added to the registry's list of sanctioned cross-module writes, each with its own failure behaviour.

**Alternatives.** The orchestrator calling higher modules directly (dependency loops, D27); events only (loses the atomic re-pointing that merge needs); a generic bulk-write service with table access (breaks ownership, D14).

**Trade-offs.** Start-up registration is implicit wiring; mitigated by a registry check that fails start-up when an expected participant is missing.

**Affected.** Platform (registry), module registry (matrix and exception list), each owner's `public.ts`, architecture check.

**Status.** Accepted by the owner 2026-12-20 with session S1 (D117); applied to Platform §13 and the module registry §6.

## D107 · Custom field values live on the owning record; definitions live in Customization · 2026-12-20

**Context.** Custom fields (CAP-040) must stay filterable, importable and reportable without breaking module ownership. The charter left value storage open (typed columns per entity or validated JSON).

**Choice.** Definitions, option sets, tags and saved views belong to MOD-CFG. Values are a `custom_values` JSONB column (and a `tag_ids` array) on each owner's own table, written only by the owner after CFG validates and normalizes them. Field types are a closed list and a populated field's type never changes. The query compiler generates typed expressions from the definitions; one GIN index per owner table serves equality. Acceptance is gated by **spike S-A**: filters on 100,000 records in one workspace must stay within the M08 budget. If not, a typed side table behind the same descriptor boundary replaces the column.

**Alternatives.** A typed value table per field value (EAV): better cross-tenant indexes, but CFG would write into other modules' records and need a polymorphic reference without a foreign key. A column per custom field (DDL per tenant): rejected, schema sprawl and unsafe at runtime.

**Trade-offs.** Range queries on custom values may scan within a workspace; accepted for the target scale and checked by the spike.

**Affected.** Customers, Leads, Sales schemas (additive columns), query compiler, Analytics descriptors, import, export.

**Status.** Proposed, gated by S-A.

## D108 · One meaning of a condition: the filter tree and the query compiler · 2026-12-20

**Context.** Saved views, automation conditions, lead scoring, routing and scheduled selections all ask whether a record matches. A second in-memory evaluator would drift from the SQL one.

**Choice.** Every condition is a filter tree compiled by the platform query compiler with the mandatory workspace and visibility conditions outside it. A Platform **condition engine** adds `id = :recordId` for single-record checks. No other rule language exists.

**Alternatives.** An in-memory expression evaluator (faster for one record, a second source of truth); a scripting or expression language (executable configuration, rejected under P6).

**Trade-offs.** One extra indexed query per evaluation; acceptable at the expected rule volume and measured in S9.

**Affected.** Platform query compiler, Analytics, Leads (scoring), Automation, Customization (views).

**Status.** Accepted by the owner 2026-12-20 with session S1 (D117); applied to Platform §19.

## D109 · A blob store port is introduced in W1 · 2026-12-20

**Context.** Large exports need somewhere to be written. Attachments (W2) need object storage, which the charter lists as new infrastructure with no decision.

**Choice.** Platform gets a `BlobStore` port with a local-disk adapter now (single server, D08) and an S3-compatible adapter later. Keys are `workspaces/<id>/<kind>/<uuid>`, so erasure deletes one prefix. Import files are not stored (rows are staged and the file is discarded). Downloads are always authorized API calls, never bearer links. Malware scanning stays a separate port introduced with attachments.

**Alternatives.** Waiting for W2 and building exports without files (caps export size); storing files in PostgreSQL (backup size and memory cost).

**Trade-offs.** Disk growth on the single host until an object store is chosen; export files expire.

**Affected.** Platform, Data transfer, Files, erasure order, deployment guide (volume and backup scope).

**Status.** Accepted by the owner 2026-12-20 with session S1 (D117); applied to Platform §14.

## D110 · Integration safety kernel · 2026-12-20

**Context.** Every provider will need stored credentials, outbound calls, inbound webhooks and public endpoints. Doing each separately multiplies the attack surface.

**Choice.** Four shared pieces, specified once: a **secret vault** with envelope encryption and key versions (key source open); a **safe HTTP client** as the only outbound path (HTTPS, allowlisted hosts from provider descriptors, IP checks after DNS, no cross-host redirects, size and time limits, per-provider circuit breaker); a **public endpoint guard** in front of every unauthenticated or key-authenticated entry; and an **inbound ledger** that saves every delivery first and processes it idempotently. Provider adapters cannot import an HTTP client; an architecture check enforces it. A provider is registered only with a verification note (links and date).

**Alternatives.** Each module doing its own (inconsistent); a third-party integration platform (new vendor, data path and cost, and a decision for the owner).

**Trade-offs.** More up-front work in W2 before the first provider works.

**Affected.** MOD-INT, Platform, threat model, architecture check, deployment (secrets inventory).

**Status.** Accepted by the owner 2026-12-20 with session S1 (D117); key from the environment (D115); applied to Platform §15–§17.

## D111 · Automation authority and runaway control · 2026-12-20

**Context.** The charter asks under whose authority an automated action runs and what limits apply.

**Choice.** A rule runs as principal `AUTOMATION` (D105) with a permission ceiling set by its author at creation; only an Owner or Admin may author a rule; a rule pauses when its author is deactivated or loses the role. Actions come from a closed, registered catalogue and call owners' public commands. Events carry `causationDepth` and `originRunId`; runs stop beyond a depth limit, respect a cooldown per rule and record and a per-workspace budget, and a rule that exceeds the budget pauses with a notification. Dry run is available before activation. Limit values are proposals confirmed in the automation specification.

**Alternatives.** Running as the triggering member (effects change with who clicks, and a Rep's edit could run an Admin's rule); running with full workspace power (no least privilege).

**Trade-offs.** Rules cannot do more than their author could; an author leaving pauses rules until an Admin takes them over.

**Affected.** MOD-AUT, Tenancy permissions, Audit, event envelope.

**Status.** Proposed.

## D112 · Channel-neutral conversations and privacy-first mailbox sync · 2026-12-20

**Context.** Conversations start with email but must serve messaging channels later. A synced personal mailbox contains private mail that must not enter a shared CRM.

**Choice.** A channel-neutral model (accounts, inboxes, conversations, append-only messages, record links) with a capability descriptor per channel. Personal mailboxes sync **matched-only**: a message is kept only when a participant is a known contact or lead, or the member shares it. Shared inboxes ingest everything into an unmatched queue. Matching never creates records silently. Messages stay separate from activities and join timelines through a registered timeline source. No provider behaviour is assumed until it is verified against official documentation (session S7).

**Alternatives.** Mirroring whole mailboxes (large privacy, storage and legal exposure); email-shaped model with later channel patches.

**Trade-offs.** Missing a message from an address not yet in the CRM until it is added; mitigated by an unmatched queue for shared inboxes and a manual share for personal ones.

**Affected.** MOD-COM, MOD-INT, MOD-FIL, Engagement timeline (registry), threat model, glossary.

**Status.** Proposed. The mailbox privacy posture needs the owner's decision ([architecture](architecture/post-mvp-architecture.md) §13, question 3).

## D113 · Communication: mailbox privacy, conversation visibility, real-time signal, first channel · 2026-12-20

**Context.** The owner's communication design was reviewed against the post-MVP architecture ([review](archive/communication-design-review.md)). Four of its open questions need the owner, and one of them is the open part of D112.

**Choice** (owner decision, 2026-12-20).
1. **Mailbox privacy: matched-only.** A personal mailbox keeps a message only when a participant is a known contact or lead, or the member shares the thread. Unmatched mail from a personal mailbox is discarded without being stored. Shared inboxes ingest everything into the unmatched queue. This settles the open part of D112 ([architecture](architecture/post-mvp-architecture.md) §13, question 3).
2. **Conversation visibility: both rules.** A member sees a conversation if they are a member of its inbox, **or** if it is linked to a record they can see. Every list and read goes through one conversation scope, in the same way records use `visibilityScope`. Whether an inbox can be marked private to opt out of the second rule stays `[OPEN]` for S7.
3. **Real-time: SSE.** Signed-in members receive Server-Sent Events carrying only "changed" signals with IDs, never record content, so visibility is rechecked on the refetch that follows. Polling stays as the fallback behind the same endpoint. This is the architectural decision for the new network boundary (AGENTS.md); the connection limits and proxy settings are set in S6 or S7. Live-chat visitors are not covered: live chat needs its own decision.
4. **First channel: email.** W2 starts with email; the providers (for example Gmail and Microsoft) are chosen after official-documentation verification in S7. Messaging channels follow; live chat comes last. The customer-segment part of §13 question 2 stays open.

**Alternatives.** Full mailbox mirror; inbox-only or record-only visibility; WebSocket; polling only; a messaging channel first.

**Trade-offs.** Matched-only misses mail from people not yet in the CRM until they are added. Visibility through linked records widens who may read a thread, so a link is a sharing act and is audited. SSE adds long-lived connections that the single small host (D08, D102) must budget for.

**Affected.** [Post-MVP architecture](architecture/post-mvp-architecture.md) §7.3, §7.4, §13; [communication review](archive/communication-design-review.md) §6; MOD-COM and MOD-NTF specifications (S6, S7); threat model.

**Status.** Accepted (owner decision, 2026-12-20). D112 stays Proposed until S7 is accepted.

## D114 · Communication: no private inboxes; leads from unknown senders only by a member · 2026-12-20

**Context.** D113 left two communication questions open: whether an inbox can opt out of linked-record visibility, and whether an unknown sender creates a lead automatically ([review](archive/communication-design-review.md) C2, C3).

**Choice** (owner decision, 2026-12-20).
1. **No private inboxes.** Every inbox follows D113's two visibility rules (inbox membership, or a visible linked record). There is no flag that opts an inbox out.
2. **A lead from an unknown sender is created only by a member.** A member chooses "Create lead" on an unmatched conversation, and Conversations calls Leads' public create command as that member, so the member's permissions, ownership rules and audit apply. Nothing creates a lead automatically from an inbound message, and Leads never consumes a Conversations event (the module registry's dependency direction).

**Alternatives.** A private-inbox flag (for example for HR or legal mail); automatic leads from unknown senders, directly or through an Automation rule.

**Trade-offs.** Sensitive mail cannot be kept in an inbox away from people who can see the linked record; a workspace that needs that keeps the mailbox unconnected. Unknown senders wait in the unmatched queue until a member acts.

**Affected.** [Post-MVP architecture](architecture/post-mvp-architecture.md) §7.4; [communication review](archive/communication-design-review.md) §3, §6; MOD-COM specification (S7). Proposed change to the accepted [communication lifecycle](workflows/communication-lifecycle.md) charter, applied with S7 through change management: its "Matching" `[OPEN]` (auto-create lead as an option) is answered "no, member action only". A later Automation action to create leads from conversations would need a new decision.

**Status.** Accepted (owner decision, 2026-12-20).

## D115 · Owner accepts D104 and D105; key-encryption key from the environment · 2026-12-20

**Context.** Session S1 (platform extensions) waits on D104 (W1 to W4 before real customers), D105 (principal kinds) and the key source for the secret vault ([architecture](architecture/post-mvp-architecture.md) §13, question 4).

**Choice** (owner decision, 2026-12-20).
1. D104 and D105 are accepted as written. D104 item 4 (release per wave or after W4) stays open.
2. The secret vault's key-encryption key is held in the environment (deployment secret configuration), behind the `SecretVault` port, with a key version on every sealed record so a key service can replace it later by re-wrapping, without a schema change. The key is never in the database, in logs or in backups of the database.
3. Post-MVP work is tracked in one short plan, [post-MVP plan](implementation-plan.md).

**Alternatives.** A managed key service now (depends on hosting, D08, not chosen); one static key without versions (rotation would need downtime).

**Trade-offs.** Anyone with both the environment and a database copy can read stored credentials; the deployment guide must keep the key out of the database backups' location.

**Affected.** [Scope](product/scope.md) (real-customer gate, applied with S11's release plan), Tenancy actor context, Audit, event envelope, Platform (B5), [deployment](architecture/deployment.md) secrets inventory (applied with S1).

**Status.** Accepted (owner decision, 2026-12-20).

## D116 · Platform extensions B1–B8 specified (session S1) · 2026-12-20

**Context.** D104 and D105 accepted (D115); S1 specifies the shared blocks every post-MVP module reuses ([extensions specification](archive/platform-extensions-specification.md)).

**Choice** (proposed).
1. **Principals.** `ActorContext` stays as the member variant; only commands a non-member may call accept the wider `Principal`, so existing code is untouched. A non-member's ceiling is a subset of a new **delegable** column in the permission matrix and of its creator's permissions; it never owns records; it is rechecked in every unit of work.
2. **Audit and events.** `actor_id` plus an `actor_label` snapshot (no foreign key), so entries stay explainable after a connection or rule is deleted. Envelope gains `actorKind`, `actorId`, `causationDepth`, `originRunId`. All additive.
3. **Participant registry** with start-up `expect` lists and topological ordering; erasure's purge order moves onto it.
4. **Blob store** keys built only by Platform; owners keep metadata with a `PENDING → READY` pattern and a sweep.
5. **Safe HTTP** on `node:https` with a validating `lookup` (connection pinned to the checked address); no new dependency.
6. **Vault**: AES-256-GCM envelope encryption, data key per secret, binding in associated data, rotation by re-wrapping the data key.
7. **Public guard**: limits before body, streamed cap, random rotatable public IDs, identical 404s, no cookies.
8. **Inbound ledger** may hold rows without a workspace until resolved, readable only by their own ID setting.
9. **Condition engine** is a wrapper over the query compiler, with revalidation at use.
10. Each block is built in the chore before its first consumer (milestone M12).

**Alternatives.** A pseudo-member per integration; a foreign key from audit to actors; an HTTP client package with built-in SSRF protection (new dependency); a key service now (hosting not chosen); a ledger per module.

**Trade-offs.** Two principal types in signatures during the expansion; a cross-tenant-shaped ledger row before resolution (mitigated by the context-keyed policy).

**Affected.** Platform, Tenancy, Audit, event catalog, threat model (TM-65 to TM-79), module registry, database design, deployment, roadmap (M12), traceability matrix. Applied only on acceptance.

**Status.** Accepted by the owner 2026-12-20 (D117) and applied to the approved documents.

## D117 · S1 accepted: delegable permissions, settled numbers, lead capture first · 2026-12-20

**Context.** Session S1 ([extensions specification](archive/platform-extensions-specification.md), D116) left the delegable permission list and its proposed numbers for the owner. The lead-capture plan asked whether lead capture should be built before W1 (its §9, question 1).

**Choice** (owner decision, 2026-12-20).
1. **Delegable permissions.** Only `leads.create`, `leads.read`, `leads.update`, `leads.assign`, `contacts.create`, `contacts.read`, `contacts.update`, `companies.create`, `companies.read`, `companies.update`, `deals.create`, `deals.read`, `deals.update`, `activities.log`, `activities.read`, `activities.update`, `tasks.create`, `tasks.read` and `tasks.update` may be given to an integration or automation. Everything else, including any later permission, is not delegable unless its specification says so.
2. **Numbers.** Outbound calls: 5 s connect, 15 s total by default and 30 s at most, 1 MiB response by default and 25 MiB at most. Circuit breaker: 10 failures in 60 s, 30 s open. Public endpoints: at most 1 MiB body. Inbound ledger rows: 30 days.
3. **S1 accepted.** D106, D108, D109, D110 and D116 are accepted; S1 is applied to the Platform, Tenancy and Audit specifications, Platform criteria AC-PLT-035–051, the event catalog, the threat model (TB-P, TB-O, TM-65–79), the module registry, database design, deployment, roadmap milestone M12 and the traceability matrix. Inbound payload retention stays `[OPEN]` (W10, readiness checklist row 18); it blocks only M12-C03's expiry step.
4. **Lead capture first.** The session order becomes S1 → S5 (integrations) → S8a (acquisition core: sources, mapping to standard lead fields, submissions, per-source assignment) → S2 → S3 → S4 → S6 → S7 → S8b (forms, public API, scoring) → S9 → S10 → S11. Build follows the same order. This changes D104 item 1's build order (W1 first); W1 to W4 are all still built before the real-customer release. Custom-field mapping waits for S2.

**Alternatives.** The original order (W1 first, lead capture in W3); other delegable lists; other numbers.

**Trade-offs.** Lead capture ships before custom fields, so mappings first target standard lead fields only. Integrations become the first post-MVP module, so their security work comes first too.

**Affected.** [Post-MVP plan](implementation-plan.md), [post-MVP architecture](architecture/post-mvp-architecture.md) §11, [lead-capture plan](archive/lead-capture-design-review.md) §6 and §9, and the documents listed in item 3.

**Status.** Accepted (owner decision, 2026-12-20).

## D118 · MOD-INT integrations specified (session S5) · 2026-12-20

**Context.** Lead capture comes first (D117). Integrations is its foundation: providers, connections, credentials, webhook intake and health ([specification](modules/integrations/specification.md)).

**Choice** (proposed).
1. A code registry of providers; each needs a descriptor and an official-documentation verification note (format in §15) before it can be registered, and is offered only when its app credentials are configured on the server.
2. Connections with five states (`ACTIVE`, `ERROR`, `NEEDS_REAUTH`, `SUSPENDED`, `REVOKED`), credentials in a separate sealed table, single-flight refresh with compare-and-set.
3. Two intake shapes: a per-connection address (custom webhook) and a per-provider address resolved through account routes, one active route per external account.
4. A custom-webhook contract signed with HMAC-SHA256 over timestamp and body, a 5-minute window and a 24-hour rotation overlap.
5. Integrations never interpret deliveries: they emit `delivery-received` for the consumer registered for the capability and expose provider-neutral notices.
6. Owner and Admin only, non-delegable; a connection acts as an `INTEGRATION` principal with the capability's permissions and no read access.
7. Settings → Integrations pages as in the mockups (`design/mockups/settings-integrations.html`, `settings-integration-detail.html`); neutral monograms until brand guidelines are checked.
8. Milestone M13 for the INT chores; the custom webhook works end to end before any OAuth provider.

**Alternatives.** One intake address per connection for every provider (fails for providers with one callback per app); credentials as columns on the connection (listing would read secret columns); the consumer parsing provider payloads (breaks P3).

**Trade-offs.** Per-provider intake needs a context-keyed route lookup; one route per account blocks agencies and their clients from both connecting the same page (owner to confirm).

**Affected.** New module MOD-INT; on acceptance: module registry, Tenancy permission matrix, event catalog, threat model §3g (TM-80–91), database design, deployment, roadmap M13, traceability matrix, documentation check.

**Status.** Accepted by the owner 2026-12-20 (D119) and applied.

## D119 · S5 accepted: integration rules and numbers · 2026-12-20

**Context.** The integrations specification (D118) left five rules and three numbers for the owner.

**Choice** (owner decision, 2026-12-20). All six approved as proposed:
1. `integrations.read` and `integrations.manage` for Owner and Admin only, not delegable (BR-INT-002).
2. One active route per external account across all workspaces; a second workspace gets `EXTERNAL_ACCOUNT_IN_USE` (BR-INT-005).
3. Workspace connections keep working after their creator is deactivated or loses their role (BR-INT-007).
4. Custom-webhook signatures: a 5-minute window and a 24-hour overlap after rotation (BR-INT-009).
5. Members with `integrations.manage` may replay `FAILED` deliveries, audited (BR-INT-010).
6. Numbers: 10 OAuth starts per member per 10 minutes; `ERROR` after 5 consecutive failures; provider queues with concurrency 2 per connection and 10 per provider.

S5 is applied: criteria file, the documentation check (module code `INT`), roadmap M13 (C01–C04), traceability matrix, module registry, Tenancy permission matrix, database design, threat model §3g (TM-80–91) and deployment.

**Alternatives.** Managers viewing integrations; several workspaces sharing an external account; connections pausing when their creator leaves.

**Trade-offs.** An agency and its client cannot both connect the same page; the one holding it must disconnect first.

**Affected.** As listed in item 6's paragraph.

**Status.** Accepted (owner decision, 2026-12-20).

## D120 · MOD-ACQ acquisition core specified (session S8a-1) · 2026-12-20

**Context.** Lead capture first (D117); integrations accepted (D119). The core turns verified deliveries into leads ([specification](modules/acquisition/specification.md)).

**Choice** (proposed).
1. **Capture sources** per connection (and per provider form), with states `DRAFT`, `ACTIVE`, `PAUSED`, `ARCHIVED`, a lead source value from the fixed list until option sets exist, and a default owner.
2. **Mappings** are immutable versions written in a closed grammar: dotted paths, fixed targets (lead fields, attribution, consent reference), and seven transforms. Nothing is evaluated. Activation requires a mapping that can produce a last name and an email or phone.
3. **Submissions** record each delivery's outcome, attribution and duplicate matches, but never the submitted values. One lead at most per external submission.
4. Leads stays the only writer of leads, through a new `createFromIntegration` command that applies every Leads rule. New system lookups (`duplicateLeadIds`, `duplicateContactIds`) return IDs only; visibility applies when they are shown.
5. Captured leads start as `NEW` with no deal or pipeline; repeats create a new lead with recorded duplicates; an inactive default owner leaves the lead unassigned and flags the source; mapping tests store nothing.
6. Provider adapters are split into S8a-2, each after its verification note.

**Alternatives.** Storing submitted values for debugging (more personal data at rest); attaching repeats to the existing lead (a new business rule); a mapping expression language (executable configuration, P6).

**Trade-offs.** A rejected submission cannot be inspected after the ledger retention ends; a repeat enquiry creates a second lead for a member to merge or archive.

**Affected.** New module MOD-ACQ; proposed changes to Leads (new requirement, BR-LEA-016 amendment, `createFromIntegration`, `duplicateLeadIds`) and Customers (`duplicateContactIds`); event catalog (promotes `EVT-integrations.delivery-received.v1`); threat model §3h (TM-92–99); roadmap M13-C05 to C07.

**Status.** Accepted by the owner 2026-12-20 (D121) and applied.

## D121 · S8a-1 accepted: lead capture rules · 2026-12-20

**Context.** The acquisition core (D120) left four rules, three numbers and changes to Leads and Customers for the owner.

**Choice** (owner decision, 2026-12-20). All approved as proposed:
1. Each capture source names a default owner (an active member) or none; if that member is inactive when a lead arrives, the lead is unassigned and the source shows `ASSIGNEE_INACTIVE` (BR-ACQ-006).
2. A repeat enquiry from a known person creates a new lead and records up to 5 matching leads and contacts; nothing is merged (BR-ACQ-007).
3. Captured leads start as `NEW` with no deal, pipeline or stage (BR-ACQ-008). This answers "set pipeline and stage" from the owner's design (lead-capture plan Q2).
4. Mapping tests store nothing; real provider test leads are processed like others (BR-ACQ-011).
5. Numbers: at most 50 mapping rules; 20 mapping tests per member per minute; 64 KiB test samples.
6. Leads gains REQ-LEA-011, an addition to BR-LEA-016 for integration-created leads, `createFromIntegration` and `duplicateLeadIds`; Customers gains `duplicateContactIds`.

S8a-1 is applied: criteria file, documentation check (module `ACQ`), roadmap M13-C05 to C07, traceability matrix, module registry, event catalog (`EVT-integrations.delivery-received.v1`), threat model §3h (TM-92–99), database design, Leads and Customers specifications.

**Alternatives.** A deal per captured lead; attaching repeats to the existing lead.

**Trade-offs.** Members merge or archive repeat leads by hand until merge exists (CAP-034).

**Affected.** As listed above; the lead-capture plan's questions 2, 3, 5 and 6 are answered.

**Status.** Accepted (owner decision, 2026-12-20).

## D122 · Google Ads lead forms adapter (session S8a-2, first provider) · 2026-12-20

**Context.** Lead capture first (D117). The first ad platform needs its verification note before its adapter (Integrations §15). Google's official webhook documentation was read on 2026-12-20 ([provider note](integrations/providers/google-ads-lead-forms.md)).

**Choice** (proposed).
1. Google Ads lead forms use the webhook with a shared key, set per form in Google Ads. No OAuth and no Google Ads API: the webhook carries the whole lead.
2. A connection gives an address and a Folio-generated key (shown once, sealed, 24-hour rotation overlap), reusable across forms. The key is compared in constant time and removed from the payload before the ledger stores it.
3. Folio answers `200 {}` after the commit and `503` when it cannot store; it never returns another `4XX` for a request with a valid key, because Google does not resend after `4XX`.
4. `lead_id` deduplicates; `form_id` selects the source; standard column IDs get a suggested mapping; campaign, ad group, creative and click ID become attribution.
5. Forms cannot be listed, so the first delivery from an unknown form creates a draft source and is rejected until the source is activated.
6. Proposed for the owner: deliveries rejected only for a missing or inactive source may be replayed while the ledger keeps their payload (addition to BR-INT-010); test leads are labelled "Test lead from Google".

**Alternatives.** The Google Ads API with OAuth (an API project and developer access, polling instead of instant delivery); returning `4XX` for unknown forms (Google would drop those leads).

**Trade-offs.** No signature or timestamp: anyone holding the key can post leads, mitigated by rotation and lead_id deduplication. Leads sent before a form's source is active need the replay addition or a manual download from Google Ads.

**Affected.** Integrations (credential purpose `webhook.shared-key`, payload redaction, always-offered providers, BR-INT-010 addition), Acquisition (`clickId` attribution, draft sources, `is_test` label), mockups.

**Status.** Accepted by the owner 2026-12-20 (D123) and applied.

## D123 · Google Ads adapter accepted; replay after activation; test-lead label · 2026-12-20

**Context.** The Google Ads lead forms design (D122) left two choices for the owner.

**Choice** (owner decision, 2026-12-20).
1. A delivery rejected only because its source was missing or not active may be replayed once the source is active, while the ledger still holds its payload (addition to BR-INT-010). This applies to every provider connection, not only Google.
2. Submissions record the provider's test flag, and test leads are labelled "Test lead from <provider>" on the source page and the lead's capture panel (addition to BR-ACQ-011).

Applied: Integrations (always-offered providers without server credentials, `webhook.shared-key` purposes, payload redaction by adapters, BR-INT-010 addition), Acquisition (draft sources on first sight of a form, `clickId` attribution, `is_test`), the Google provider note (Approved).

**Status.** Accepted (owner decision, 2026-12-20).

## D124 · Meta Lead Ads adapter design · 2026-12-20

**Context.** S8a-2 needs a Meta adapter. Meta delivers per app (one callback for every customer), sends only lead IDs, drops unacknowledged notices after 36 hours, and needs App Review and Business Verification before any customer can connect. Verified against Meta's official developer pages on 2026-12-20 (Graph API v27.0): [provider note](integrations/providers/meta-lead-ads.md).

**Choice** (proposed).
1. OAuth with Facebook Login for Business (`config_id`), `state` binding and a server-side code exchange; no PKCE, because Meta does not document it.
2. One connection per chosen Page. The long-lived user token is kept sealed on the OAuth state only for the Page picker (at most 30 minutes); Folio stores only Page tokens.
3. Per-app intake at `/hooks/p/meta-lead-ads`: the `GET` handshake with a configured verify token; `X-Hub-Signature-256` checked over the raw body; a batch is split into one ledger row per notice and routed by `page_id`.
4. Answers fetched by `leadgen_id` with the Page token; code 190 marks the connection `NEEDS_REAUTH`; throttling retries without counting an attempt.
5. Proposed numbers for the owner: reconciliation every 6 hours over the last 48 hours for active sources, and a backfill of up to 30 days when a source is activated.
6. Draft sources and replay as for Google (D123); consent recorded as the checked checkbox keys only.
7. Disconnect removes the Page subscription and deletes the Page token. A data deletion instructions URL is proposed (the owner's privacy policy, W10).

**Alternatives.** One connection per Facebook login covering many Pages (one failure or route conflict affects all Pages); polling only (minutes-to-hours delay and higher rate-limit use); keeping the user token (more to protect, 60-day expiry).

**Trade-offs.** Customers wait for Folio's App Review and Business Verification. Meta sends no timestamp, so replays are stopped only by `leadgen_id` deduplication. Reconciliation costs API calls against a per-Page budget.

**Affected.** Integrations (batch split, pending user token, per-account connections after one login, `SUBSCRIBE_FAILED`, optional PKCE), Acquisition (consent keys, reconciliation and backfill), post-MVP plan owner task P1, mockups (Page picker).

**Status.** Accepted by the owner 2026-12-20 (D125) and applied.

## D125 · Meta Lead Ads adapter accepted · 2026-12-20

**Context.** The Meta Lead Ads design (D124) left four choices for the owner.

**Choice** (owner decision, 2026-12-20).
1. One connection per Facebook Page.
2. Reconciliation every 6 hours over the last 48 hours for active sources; a backfill of up to 30 days offered when a source is activated. Applies to every provider with `backfill`.
3. Consent is recorded as the keys of the ticked consent boxes, not the wording.
4. Data deletion through an instructions URL, not a callback.

Applied: Integrations (optional PKCE, `pending_grant` on OAuth states, the account picker flow, `SUBSCRIBE_FAILED`, per-app batch split), Acquisition (consent keys, reconciliation and backfill under BR-ACQ-001), the Meta provider note (Approved).

**Status.** Accepted (owner decision, 2026-12-20).

## D126 · TikTok Lead Generation adapter design · 2026-12-20

**Context.** S8a-2's last adapter. TikTok's Marketing API v1.3 lets a CRM partner subscribe per ad account with its own callback URL and list published lead forms, but documents no signature for lead webhooks. One authorization yields one non-expiring token for several ad accounts. Verified in a browser against TikTok's official developer portal and Help Center on 2026-12-20: [provider note](integrations/providers/tiktok-lead-generation.md).

**Choice** (proposed).
1. OAuth with the advertiser authorization URL and `state`; no PKCE (not documented). If `state` is not echoed, the adapter is not built as designed.
2. The account picker (D125): one connection per chosen ad account (Admin access needed), routed by `advertiser_id`.
3. Per-connection intake: each connection's subscription uses its own `/hooks/c/{publicId}` as the callback URL.
4. Every lead is fetched through `/lead/get/` before it is used; the answers in the notice are ignored, because lead webhooks have no documented signature. A signature, if confirmed, is also required.
5. Connections from one authorization share a grant ID: a token error marks all of them `NEEDS_REAUTH`, reauthorization fixes all, and the token is revoked only when the last one is disconnected.
6. Forms are discovered on connect and become draft sources at once; reconciliation and backfill use lead tasks in the three data regions (D125 numbers).
7. A **Send test lead** action through TikTok's test lead API, labelled as a test lead.
8. Instant Form leads of ad accounts only; direct-message leads and Business Center form libraries later.

**Alternatives.** Trusting the notice's answers (forgeable without a signature); one connection per authorization covering many accounts (one failure stops all, route conflicts block the whole connect); polling lead tasks only (delay, heavy downloads).

**Trade-offs.** One extra API call per lead. Connections share a token, which couples their health. Customers wait for TikTok's developer app approval.

**Affected.** Integrations (`grant_id`, `provider_subscription_id`, batch split for every intake, `LEAD_NOT_FOUND`), Acquisition (draft sources from discovery, Send test lead), post-MVP plan owner task, mockups (ad account picker).

**Status.** Accepted by the owner 2026-12-20 (D127) and applied.

## D127 · TikTok Lead Generation adapter accepted; S8a-2 complete · 2026-12-20

**Context.** The TikTok design (D126) left four choices for the owner.

**Choice** (owner decision, 2026-12-20).
1. Connections from one authorization share a grant: a token failure marks all of them for reauthorization, and the token is revoked only with the last disconnect.
2. Every lead is fetched from the provider's API before use when deliveries carry no documented signature.
3. A Send test lead action where the provider offers a test-lead API.
4. Instant Form leads of ad accounts only; direct-message leads and Business Center form libraries later.

Applied: Integrations (`grant_id`, `provider_subscription_id`, batch split for every intake, fetch-before-use, `LEAD_NOT_FOUND`, grant-aware revocation), Acquisition (draft sources from discovery, Send test lead), the TikTok provider note (Approved). S8a (lead capture adapters) is fully specified.

**Status.** Accepted (owner decision, 2026-12-20).


## D128 · Remaining post-MVP design written in one batch, reviewed once · 2026-12-21

**Context.** After S1, S5 and S8a, nine design sessions remained (S2, S3, S4, S6, S7, S8b, S9, S10, S11). Each was planned to stop for the owner's approval before the next began ([architecture §11](architecture/post-mvp-architecture.md#11-specification-program)). On 2026-12-21 the owner asked for the full product design, end to end, with every feature.

**Choice** (owner decision, 2026-12-21).
1. **Scope.** Specifications, acceptance criteria, threat-model sections, roadmap chores and traceability rows for every remaining session, and HTML mockups for every new screen, in the approved design system.
2. **Pace.** All sessions are written in the D117 order in one batch, without stopping between them. Each session still records its own decision (D129 to D137) as **Proposed**, and the owner reviews the whole batch once. This replaces the one-session-per-approval rule for this batch only.
3. **Open questions.** Where an owner question is still open, the recommendation already written in the owning document ([architecture §13](architecture/post-mvp-architecture.md#13-open-questions-for-the-owner), [communication review §6](archive/communication-design-review.md#6-open-questions-for-the-owner), [lead-capture plan §9](archive/lead-capture-design-review.md#9-open-questions-for-the-owner)) is applied and marked Proposed. Every applied recommendation is listed in D137 for the owner to accept or change. Questions with no recommendation, and legal questions (jurisdiction, retention, W10), stay `[OPEN]`.
4. **Approved documents.** Changes to approved specifications (Tenancy, Customers, Leads, Acquisition, Integrations) are written into them in clearly marked "Proposed (Dnnn)" sections, so the owner can review one diff. A rejected session is removed by deleting its sections; nothing is built from a Proposed section (D15).
5. **Spikes.** Spikes S-A (custom values), S-B (PDF engine) and S-E (malware scanner) cannot run in a design session. The specifications that depend on them are written with the spike as an entry condition of the first chore that needs it, not as a reason to stop.

**Alternatives.** One session per approval (the plan until now); parallel agents per session.

**Trade-offs.** A much larger single review, and later sessions build on earlier ones that are not yet accepted, so one change in review may ripple. Mitigated by the S11 consistency review at the end and by keeping every choice traceable to a recommendation.

**Affected.** Every document listed in D129 to D137; [post-MVP plan](implementation-plan.md); [design program](planning/design-program.md).

**Status.** Accepted (owner decision, 2026-12-21).

## D129 · MOD-CFG customization specified (session S2) · 2026-12-21

**Context.** Written under D128. Custom fields, pick lists, tags, saved views and lifecycle stages are the first W1 module ([specification](modules/customization/specification.md)); D107 placed values on the owning records.

**Choice** (proposed).
1. One option-set mechanism serves custom pick lists, **lead sources** (BR-LEA-012 becomes an option set seeded with the same ten values) and **lifecycle stages** (seeded Prospect, Customer, Former customer).
2. Eleven field types; key and type never change; archive, never delete; required checked on write only.
3. Values stored by owners in `custom_values`, validated by Customization; tags as `tag_ids`; both through the owners' own commands and audit (keys only).
4. Saved views store a filter tree, never SQL; private, team or workspace; revalidated at use, shown as needing attention instead of applying part of a filter.
5. Permissions `customization.manage` (Owner, Admin), `tags.manage` (Owner, Admin, Manager), `views.share` (Owner, Admin, Manager).
6. Limits from the architecture's recommendation (§13 question 9): 100 fields per entity, 50 views per member. Tags per workspace stays `[OPEN]` (proposed 500).
7. Spike S-A is an entry condition of M14-C04, with the typed side table as the recorded fallback.

**Alternatives.** EAV value rows; a separate lifecycle field instead of an option set; field-level permissions now.

**Trade-offs.** JSONB values depend on S-A for list speed; lead source becomes a runtime-validated string in the contract.

**Affected.** Customization (new), Leads BR-LEA-012, Customers (lifecycle), Sales (values), Analytics (descriptors), Tenancy permissions, roadmap M14, matrix, threat model §3i, mockups `settings-customization.html`, `leads-views.html`.

**Status.** Proposed. Accepting it also accepts D107 and D108.

## D130 · MOD-DAT data transfer specified (session S3) · 2026-12-21

**Context.** Written under D128 ([specification](modules/data-transfer/specification.md)).

**Choice** (proposed).
1. CSV import of companies, contacts and leads as a resumable process manager (upload, map, dry run, commit), through owners' registered `import` participants, as the importing member.
2. Duplicates are **skipped, never updated** (architecture §13 question 8 recommendation). Companies are created from a column only when the importer chooses it.
3. Limits 5 MiB and 10,000 rows (question 9 recommendation); one running job per workspace; staged cells kept 7 days after the job ends.
4. Export of lead, contact, company and deal lists through the compiled list query, visible columns only, formulas neutralized; up to 5,000 rows streamed, larger through the Blob store, creator-only download, 7-day expiry.
5. `data.import` and `data.export` for Owner, Admin and Manager.

**Alternatives.** Update-on-match import; storing the uploaded file; bearer download links.

**Trade-offs.** No update path means a second import cannot fix existing records; the maximum export size and export rate stay `[OPEN]` and block M15-C03.

**Affected.** Data transfer (new), Customers and Leads (`import_job_id`, participants), Sales (export participant), roadmap M15, matrix, threat model §3j, mockups `import.html`, export dialog.

**Status.** Proposed.

## D131 · Merge, bulk reassignment, departments, custom roles and sharing specified (session S4) · 2026-12-21

**Context.** Written under D128 as Proposed sections of the [Tenancy](modules/tenancy/specification.md#post-mvp-w1-extensions-proposed-d131-session-s4) and [Customers](modules/customers/specification.md#post-mvp-w1-extensions-proposed-d131-session-s4) specifications.

**Choice** (proposed).
1. **Merge** of contacts and companies with field-by-field resolution, B2 `merge` participants, a tombstone with `merged_into_id`, and undo within a window (question 8 recommendation; the window stays `[OPEN]`, proposed 24 hours).
2. **Bulk reassignment** as a resumable job with B2 `reassign` participants, per-record audit with the job ID.
3. **CAP-042 kept in W1 as its last item** (question 10 recommendation), behind an independent security review: departments group teams; custom roles choose catalogue permissions with own, team, department or all scope and never Owner-only permissions; record shares give read or edit only. Share semantics stay `[OPEN]` for the owner's confirmation.
4. One scope description from `visibilityScope(actor)` is the only visibility logic.
5. Permissions `members.reassign`, `departments.manage`, `roles.manage`, `records.share`, `contacts.merge`, `companies.merge`.

**Alternatives.** Merge without undo; sharing through teams only; dropping CAP-042 to later.

**Trade-offs.** CAP-042 is the riskiest change of W1; the review gate and the single scope description contain it.

**Affected.** Tenancy, Customers, Sales, Leads and Engagement (participants), roadmap M16, matrix, threat model §3k, mockups `settings-reassign.html`, `settings-departments.html`, `contact-merge.html`, `settings-roles.html`.

**Status.** Proposed. CAP-042's part also needs the independent security review before acceptance.

## D132 · Files, notifications and the signal stream specified (session S6) · 2026-12-21

**Context.** Written under D128 ([Files](modules/files/specification.md), [Notifications](modules/notifications/specification.md), [Platform §20](modules/platform/specification.md#20-signal-stream-b9-req-plt-028-proposed-d132)).

**Choice** (proposed).
1. Files on leads, contacts, companies, deals, messages and quotes; type from content against an allowlist without HTML or SVG; **mandatory malware scan** before any download (question 5 recommendation; the scanner is chosen by spike S-E); attachment-only downloads rechecking the parent's visibility.
2. Notifications for a closed list of kinds from promoted events, composed at read time so a hidden record is never named; preferences per kind; mandatory kinds for integration and automation problems.
3. The accepted real-time choice (D113) as Platform block B9: SSE signals with topic and IDs only, polling fallback, connection limits proposed and measured in M17-C01.

**Alternatives.** Attachments without scanning; notification text stored at write; WebSocket.

**Trade-offs.** A scanner may not fit the smallest host; file limits and notification retention stay `[OPEN]` (proposed 25 MiB, 5 GiB, 90/180 days).

**Affected.** Files and Notifications (new), Platform §20, event catalog §2b, roadmap M17, matrix, threat model §3l, mockups `deal-files.html`, `notifications.html`.

**Status.** Proposed.

## D133 · MOD-COM conversations specified (session S7) · 2026-12-21

**Context.** Written under D128 from the [communication review](archive/communication-design-review.md) and D112 to D114 ([specification](modules/conversations/specification.md)).

**Choice** (proposed).
1. Email first: personal and shared mailboxes on INT connections; matched-only storage for personal mailboxes; unmatched list for shared ones.
2. Conversation scope = inbox members, or anyone who can see a linked record; no private inboxes.
3. Internal notes inside conversations, never sendable (review question 7 recommendation); no IMAP/SMTP with customer-typed servers (question 6 recommendation).
4. Sending as a state machine outside transactions; templates with a closed merge-field list; sanitized HTML in a sandboxed frame with remote images blocked.
5. Personal connections in Integrations for any member (BR-INT-018).
6. Gmail and Microsoft adapters each wait for their official-documentation verification note, which this batch does **not** write.

**Alternatives.** Mirroring whole mailboxes; IMAP first; notes as activities.

**Trade-offs.** Two adapters blocked on verification; size and history limits stay `[OPEN]` (proposed 1 MiB, 30 days).

**Affected.** Conversations (new), Integrations, Customers (lookup), Engagement (timeline port), Tenancy permissions, event catalog, roadmap M18, matrix, threat model §3m, mockups `inbox.html`, `settings-inboxes.html`.

**Status.** Proposed. Accepting it also accepts D112.

## D134 · Web forms, the public API and lead scoring specified (session S8b) · 2026-12-21

**Context.** Written under D128 as Proposed sections of [Acquisition](modules/acquisition/specification.md#s8b-extensions-proposed-d134), [Integrations](modules/integrations/specification.md#s8b-extensions-proposed-d134) and [Leads](modules/leads/specification.md#s8b-extensions-proposed-d134).

**Choice** (proposed).
1. Web forms are capture sources of kind `FORM` on a hosted, frame-restricted page; the same processing as webhooks.
2. Spam defence by honeypot, signed time token and rate limits, with a `ChallengeVerifier` port but no provider (question 6 recommendation).
3. Consent text is the customer's, versioned by Folio (question 7 recommendation); jurisdiction stays `[OPEN]`.
4. API keys at most 1 year (the `api_keys` recommendation), ceiling within delegable permissions, at most 20 active per workspace (proposed); public API v1 on leads, contacts and companies, additive-only, with the deprecation period `[OPEN]`.
5. Rule-based lead scoring with versioned models, evaluated through B8, explained per lead.
6. A lead sources report by source and campaign.

**Alternatives.** A script widget; a captcha from the start; scoring computed in the request.

**Trade-offs.** Human-paced spam passes until a challenge is added; the public API promise constrains later changes.

**Affected.** Acquisition, Integrations, Leads, Analytics (report), roadmap M19, matrix, threat model §3n, mockups `settings-forms.html`, `form-public.html`, `reports-sources.html`, `settings-api-keys.html`, `settings-scoring.html`.

**Status.** Proposed.

## D135 · MOD-AUT automation and routing specified (session S9) · 2026-12-21

**Context.** Written under D128 ([specification](modules/automation/specification.md)); builds on D111.

**Choice** (proposed).
1. Rules with immutable versions, a closed trigger catalogue (events and schedules), filter-tree conditions through B8, and a closed action catalogue: create task, assign owner, add or remove tag, set custom field or lifecycle stage, add note, notify.
2. **No stage moves and no customer email by rule** in the first release (question 11 recommendation).
3. Authority per D111; runaway control with depth 3 (architecture proposal), a 60-second cooldown, 1,000 runs per workspace per hour and 300 per rule (proposed, to confirm); dry run; run history.
4. 200 rules per workspace (question 9 recommendation).
5. Lead routing (fixed, round robin, fewest open) through Leads' `assignment-policy` port, so leads are born assigned.

**Alternatives.** Webhook actions; branching rules; routing as an asynchronous reassignment.

**Trade-offs.** A deliberately small catalogue; run history retention `[OPEN]` (proposed 90 days).

**Affected.** Automation (new), Leads, Acquisition, Tenancy (events, permissions), event catalog §2b, roadmap M20, matrix, threat model §3o, mockups `settings-automation.html`, `automation-rule.html`.

**Status.** Proposed. Accepting it also accepts D111.

## D136 · MOD-SOP sales operations specified (session S10) · 2026-12-21

**Context.** Written under D128 ([specification](modules/sales-operations/specification.md)).

**Choice** (proposed).
1. Product catalog; quotes with snapshotted lines, per-line discounts and exact decimal money with one rounding rule (half up per line).
2. **No tax calculation** until the jurisdiction is answered (question 7 recommendation); an optional note may state tax terms.
3. Sent quotes are immutable; revisions are new versions; expiry is automatic.
4. **Acceptance recorded by a member** (question 12 recommendation); view-only share links with expiry and revocation; the deal's stage is never changed by a quote.
5. PDF rendered in the worker from a fixed template, engine chosen by spike S-B.
6. Targets per member or team per month or quarter for won value or count, computed from deals at view time.

**Alternatives.** Customer acceptance through the link; tax classes now; stored attainment.

**Trade-offs.** Quote numbering may need changes once the jurisdiction is known; default validity and link margin are proposals (30 days each).

**Affected.** Sales operations (new), Sales (`updateAmount`), Files, Analytics, roadmap M21, matrix, threat model §3p, mockups `products.html`, `quote-detail.html`, `targets.html`.

**Status.** Proposed.

## D137 · Post-MVP consistency review and release plan (session S11) · 2026-12-21

**Context.** Written under D128 as the last session of the batch ([consistency review](planning/post-mvp-consistency-review.md)).

**Choice** (proposed).
1. The cross-checks in the review (contracts, foreign keys, events, permissions, threat model, traceability, roadmap order) pass; the gaps it lists are recorded, not silently fixed.
2. Release plan: build in the D117 order (M12 to M21), then M22 release readiness; **release to real customers only after W4**, with a checkpoint at the end of each wave where the owner may choose to release earlier (architecture §13 question 1 recommendation: "decide at each wave's end").
3. Every recommendation applied under D128 is listed in the review's §4 for the owner to accept or change, and every remaining `[OPEN]` item in its §5.

**Status.** Proposed.

## D138 · Expansion batch: every feature in the owner's list is designed · 2026-12-21

**Context.** The owner compared Folio with a 23-module feature list (priorities P0 to P3) and asked for "all the missing features" designed end to end, with short, clear documents.

**Choice** (accepted, owner's instruction).
1. Design, as Proposed specifications with mockups, every listed feature Folio lacked: MFA (D139), billing (D140), WhatsApp and templates (D141), calendar and booking (D142), marketing (D143), support tickets (D144), invoices and payments (D145), staff performance report and outbound webhooks (D146), AI assistant (D147), website builder (D148).
2. New capabilities: CAP-044 MFA, CAP-055 calendar and scheduling, CAP-056 outbound webhooks, CAP-066 marketing campaigns, CAP-095 staff performance report, CAP-128 website builder. CAP-054 (WhatsApp only), CAP-080, CAP-092, CAP-093, CAP-100 and CAP-120 move from catalogue to Proposed.
3. Build order after M22, in three expansion waves: **E1** M23 MFA, M24 billing, M25 WhatsApp (the owner's P0 items); **E2** M26 calendar, M27 marketing; **E3** M28 support, M29 invoices, M30 team report and webhooks, M31 assistant, M32 sites; then M33 release readiness.
4. Recommendation, not decided: the owner marks MFA, billing and WhatsApp as P0. If they must be in the first paid release, build M23 and M24 right after M12 (they need its vault and inbound ledger), before M14. The owner chooses.
5. Documents use the short form: no stories section; tables first.

**Status.** Accepted (owner's instruction); the specifications it lists are Proposed.

## D139 · MFA with authenticator apps · 2026-12-21

**Choice** (proposed). TOTP (RFC 6238) with 10 hashed recovery codes; password then code before any session; workspace Owners can require MFA. No SMS codes (SIM-swap risk), no passkeys yet. Lost device without codes needs operator recovery, `[OPEN]`.
**Affected.** [Identity](modules/identity/specification.md#expansion-multi-factor-authentication-proposed-d139), Tenancy setting, M23, threat model §3q, mockup `account-security.html`.
**Status.** Proposed.

## D140 · Billing through a hosted payment provider · 2026-12-21

**Choice** (proposed). New module MOD-BIL. Plans with entitlements from a closed key list; provider-hosted checkout and portal (recommended Stripe Billing); webhooks through the inbound ledger; trial, grace, then read-only lock, never deletion. Lower modules read limits through a Platform `entitlements` port, so they never depend on Billing. Prices, limits, trial and grace lengths are `[OPEN]`.
**Affected.** [Billing](modules/billing/specification.md), Platform (port), M24, threat model §3r, mockup `settings-billing.html`.
**Status.** Proposed.

## D141 · WhatsApp as the first messaging channel · 2026-12-21

**Choice** (proposed). WhatsApp Business Platform (Cloud API) adapter inside Conversations; 24-hour window enforced; templates written in Folio and approved by Meta; consent per person and channel owned by Conversations and used by Marketing. Messenger and live chat stay out. Needs a verification note and Meta business verification.
**Affected.** [Conversations](modules/conversations/specification.md#expansion-whatsapp-channel-and-templates-proposed-d141), M25, threat model §3s, mockups `inbox-whatsapp.html`, `settings-templates.html`.
**Status.** Proposed.

## D142 · Calendar, calendar sync and booking pages · 2026-12-21

**Choice** (proposed). New module MOD-CAL. Meetings with one linked record; Google and Microsoft calendar push with free/busy read only (same privacy line as D113); booking pages per member or team; completed meetings log an activity.
**Affected.** [Calendar](modules/calendar/specification.md), M26, threat model §3t, mockups `calendar.html`, `booking-public.html`.
**Status.** Proposed.

## D143 · Marketing campaigns through an email service provider · 2026-12-21

**Choice** (proposed). New module MOD-MKT. Segments through the condition engine; email and WhatsApp campaigns only to subscribed people; mandatory unsubscribe and postal address; suppression; click tracking without open pixels; sending through a provider on a separate domain. Whether "unknown" consent may receive email is `[OPEN]` (jurisdiction).
**Affected.** [Marketing](modules/marketing/specification.md), scope (bulk email via provider only), M27, threat model §3u, mockups `campaigns.html`, `campaign-editor.html`.
**Status.** Proposed.

## D144 · Support tickets with SLA targets · 2026-12-21

**Choice** (proposed). New module MOD-SUP. Tickets from conversations, by hand or from a support inbox; five states; SLA targets per priority in business hours; warnings at 80% and breach. No customer portal or surveys.
**Affected.** [Support](modules/support/specification.md), M28, threat model §3v, mockup `tickets.html`.
**Status.** Proposed.

## D145 · Invoices and payment links · 2026-12-21

**Choice** (proposed). Invoices from accepted quotes in Sales operations; gap-free numbers at issue; void instead of edit; manual payments and provider payment links on the workspace's own account. No tax until the jurisdiction answer, which blocks M29.
**Affected.** [Sales operations](modules/sales-operations/specification.md#expansion-invoices-and-payments-proposed-d145), M29, threat model §3w, mockup `invoice-detail.html`.
**Status.** Proposed.

## D146 · Team report and outbound webhooks · 2026-12-21

**Choice** (proposed). A team performance report in Analytics with written definitions and role scope; signed outbound webhooks for a closed event list in Integrations, so Zapier and Make can connect. No marketplace.
**Affected.** [Analytics](modules/analytics/specification.md#expansion-staff-performance-report-proposed-d146), [Integrations](modules/integrations/specification.md#expansion-outbound-webhooks-proposed-d146), M30, threat model §3w, mockups `reports-team.html`, `settings-webhooks.html`.
**Status.** Proposed.

## D147 · AI assistant with confirmed actions · 2026-12-21

**Choice** (proposed). New module MOD-AIA, off by default. Summaries, reply drafts, next steps; actions from a closed list run only after the member confirms each, as that member. Context only from what the member can see; no content stored. Recommended provider Anthropic Claude; zero-retention terms `[OPEN]` before release.
**Affected.** [Assistant](modules/assistant/specification.md), M31, threat model §3x, mockup `deal-assistant.html`.
**Status.** Proposed.

## D148 · Website builder from fixed blocks · 2026-12-21

**Choice** (proposed). New module MOD-SIT. Landing pages from a closed block list, no custom code; static publish on a separate cookie-less origin; forms and booking embedded; custom domains by DNS proof; cookie-free daily visit counts; funnels up to 5 steps. Pages domain and TLS depend on hosting (D08).
**Affected.** [Sites](modules/sites/specification.md), M32, threat model §3x, mockups `sites.html`, `site-editor.html`.
**Status.** Proposed.

## D149 · Billing right after M12; one implementation plan · 2026-12-21

**Context.** The owner asked to move billing right after M12 and to keep one unified implementation plan in `docs/`.

**Choice** (accepted, owner's instruction).
1. Billing (M24) is built right after M12, before lead capture (M13). It needs only the MVP and M12 (vault, inbound ledger, safe HTTP). Its banners come from the billing state, not Notifications. M13 now waits for M24, and M25 waits for M23 instead.
2. Milestone IDs stay unchanged, because hundreds of references use them. The build order is the table in the plan, not the number.
3. [implementation-plan.md](implementation-plan.md) replaces `MVP-IMPLEMENTATION-PLAN.md`, `prompt.md` and `planning/post-mvp-plan.md`. Finished design reviews move to [archive/](archive/README.md).

**Supersedes.** D138 item 4 (the recommendation on MFA and billing order).
**Status.** Accepted.

## D150 · Build everything: designs accepted, standing approval to M33 · 2026-12-21

**Context.** The owner asked to start building and to finish every milestone in order with no module, feature or milestone skipped, acting as project manager.

**Choice** (accepted, owner's answers of 2026-12-21).
1. **Designs accepted.** D129 to D149 are Accepted as written, with every recommendation in the [consistency review](planning/post-mvp-consistency-review.md) §4 and §7. Build follows the [implementation plan](implementation-plan.md#build-order).
2. **Standing approval extended.** [Autonomous delivery](governance/autonomous-delivery.md) (D84) now covers every chore from M11-C01 to M33-C03. Its stop list still applies.
3. **M11 with settings.** The erasure waiting period and backup retention are configuration values. Their defaults are 30 days and 30 days, marked `[OPEN]` until the legal answers (W10). The owner confirms them before real customers.
4. **Billing with sample plans.** Plans, prices and limits load from an editable seed file of clearly labelled samples. The payment provider runs in test mode. No real charging until the owner sets prices.
5. **Providers behind ports.** Each provider is built against its official API behind a port, with a fake for tests and sandbox or test modes: Stripe (billing and invoice payments), Meta WhatsApp Cloud API, Google and Microsoft (mail and calendar), Anthropic Claude (assistant), and an SMTP or HTTP email provider for marketing. Live use needs the owner's credentials.
6. **Testing.** At the end of each module, its flows are tested in the browser with Playwright. Each milestone runs only the tests for what is built.

**Status.** Accepted.

## D151 · Target M14 to M20 first; prerequisites only · 2026-12-21

**Context.** The owner asked to complete only M14 to M20 now, committing each chore in logical groups without waiting for review, and will test once M20 is done.

**Choice** (accepted, owner's instruction).
1. **Order.** M12 → M13 → M14 → M15 → M16 → M17 → M18 → M19 → M20. M12 and M13 stay because M14 to M20 build on them: participant registry, condition engine and blob store (M14, M15), principal kinds (M19, M20), and capture sources (M19 extends M13).
2. **Deferred, not skipped.** M11-C02 (erasure runner) and M24 (billing) move to right after M20. New modules still register their erasure purgers, so M11-C02 finds them. Nothing in M13 to M20 reads billing; plan limits are added to each module when M24 lands.
3. **Owner-set values.** Where a chore waits on a value the owner sets (undo window, import and export limits, file limits, share semantics), it ships as configuration with a stated default marked `[OPEN]`, as in D150 item 3.
4. **Gates run by the agent.** Spikes S-A and S-E run as the first step of their chores, and their results are recorded. The independent CAP-042 review before M16-C03 runs as a separate security-review agent. Gmail and Microsoft adapters are built against their APIs with fakes and sandbox (D150 item 5); live use waits for the owner's app registrations.

**Supersedes.** D149 item 1 for the order only: M24 now follows M20.
**Status.** Accepted.

## D152 · OAuth return codes and per-provider routing at intake · 2026-12-22

**Context.** Building M13-C03 showed three gaps in Integrations §G and §12.

**Choice** (agent, under D84 and D151).
1. **`ACCOUNT_MISMATCH`.** Reauthorizing with a different provider account than the connection holds ends the return with `?error=ACCOUNT_MISMATCH`; the connection is unchanged. The spec listed no code for it.
2. **Routing at intake.** A per-provider delivery's notices are routed while the request is answered, through a function that returns only the account route's workspace and connection. A notice no route claims is stored without a workspace and `REJECTED` with `ROUTE_NOT_FOUND` at once, instead of waiting for a background step. The outcome is the one §12 describes; it needs no new background step or wider read.
3. **One row per notice, each committed on its own.** Every row is committed before the provider hears back, as §12 requires, but not in one transaction: a failure part-way answers 5xx, the provider sends the batch again, and rows already stored deduplicate by their object ID.

**Status.** Accepted. Integrations §G and §12 updated.

## D153 · Erasure purger interface; health counting; replay limits · 2026-12-22

**Context.** M13-C04 needs Integrations' erasure part before the erasure runner exists (M11-C02 follows M20, D151), and the specification leaves three details open.

**Choice** (agent, under D84 and D151).
1. **Erasure purger.** Platform defines the `erasure-purger` participant kind now: `prepare(workspaceId)` runs once outside any transaction for work at other systems and never stops the erasure; `purge(tx, workspaceId, limit)` deletes a batch in the runner's transaction until it returns 0; `after` orders purgers. M11-C02 builds the runner, ledger and `folio_erasure` role on it.
2. **Health counting.** A processed delivery counts as a success and a failed one as a failure; a rejected delivery is the payload's fault and does not count. Only `ACTIVE` and `ERROR` change status; other statuses record times only.
3. **Replay.** Only a `FAILED` delivery whose payload is still kept can be replayed; it returns to `RECEIVED` and runs the whole pipeline again under a new event.

**Status.** Accepted. Platform §10 and Integrations §12 updated.


## D154 · Capture sources: who creates them, test warnings, mapping editor · 2026-12-22

**Context.** M13-C06 needs four details that Acquisition §G, §11 and §J leave open.

**Choice** (agent, under D84 and D151).
1. **Member-created sources.** A member creates a source only for a connection whose provider has its own intake address per connection (the custom webhook). Sources of providers with one shared intake (Meta and others) are created from the provider's forms. Any other connection gets 400 `SOURCE_NOT_SUPPORTED`.
2. **Attribution length.** An attribution value over 500 characters is cut, with warning `TRUNCATED`; it is not rejected.
3. **Warning codes.** The test operation's warnings form a closed list: `PATH_MISSING`, `VALUE_NOT_IN_TABLE`, `DATE_INVALID` and `TRUNCATED`. An invalid date is left out.
4. **Mapping editor.** The dialog edits the incoming field of each Folio field, and the phone country. New rules get default clean-up steps (trim, single spaces, lowercase for email). A rule keeps any saved steps, including value tables, defaults and length limits, which only the API sets for now.

**Status.** Accepted. Acquisition §G and §J apply as written. Item 4 is a UI simplification and is listed in the review log.

## D155 · Lead capture processing: ledger-only outcomes and reject attention · 2026-12-22

**Context.** M13-C07 needs four details that Acquisition §E, §F and §H leave open.

**Choice** (agent, under D84 and D151).
1. **Ledger-only outcomes.** Some outcomes are recorded only on the delivery, with no submission: `SOURCE_NOT_CONFIGURED`, `SOURCE_NOT_ACTIVE`, `PERMISSION_MISSING` (the connection's ceiling lacks `leads.create`, or `leads.assign` with an owner) and `PAYLOAD_MISSING` (the content is past its retention). Because nothing is written on the source, a replay after the cause is fixed can still create the lead.
2. **Mapping rejects attention.** `MAPPING_REJECTS` is set when more than 10 of the source's last 20 submissions were rejected, and cleared when that is no longer so. `ASSIGNEE_INACTIVE` takes precedence. Attention changes do not change the source's version.
3. **Purge order.** Integrations' erasure purger runs after `acquisition.workspace`, because sources name connections. Submissions name leads, so Leads' purger (M11-C02) must run after it too.
4. **Duplicate lookup timing.** Duplicates are looked up before the lead is created, so the new lead is never among them.

**Status.** Accepted. Acquisition §H applies as written.

## D156 · Pick lists: seeding, the lead-source widening and option rules · 2026-12-22

**Context.** M14-C01 needs six details that Customization §E–§G leave open.

**Choice** (agent, under D84 and D151).
1. **Seeding.** The migration seeds Lead sources and Lifecycle stages for every existing workspace. A newer workspace gets them on first use, inserted if absent; no hook on workspace creation.
2. **Lead-source widening.** The fixed lead-source enum becomes the key pattern `^[A-Z0-9_]{1,40}$` in the contract. `pnpm api:diff` reports this as breaking (enum removed, pattern added). It is the widening §G describes; the only client is our web, and there is no public API yet.
3. **Refusals.** A value that is not an active option of its list is 400 `INVALID_INPUT` with the field named. On edit, a record may keep the archived value it already holds.
4. **Restore and repeats.** A restored option goes to the end of the list. Archiving an archived option or restoring an active one changes nothing and answers 200.
5. **Reading.** Listing pick lists needs `workspace.settings.read`, which every role holds ("any member").
6. **Filter builder.** Lead source and lifecycle stage as filter-builder fields arrive with the custom descriptors in M14-C04. The lists' own quick filters ship now.

**Status.** Accepted. Customization §G applies as written.

## D157 · Custom field definitions: conflicts, built-in labels, audit and options · 2026-12-22

**Context.** M14-C02 needs five details that Customization §E–§G and §J leave open.

**Choice** (agent, under D84 and D151).
1. **Conflicts.** A key in use (archived fields too) is 409 `FIELD_KEY_EXISTS`, as §G says. An active field with the same label is 409 `FIELD_LABEL_EXISTS`, a code §G does not name. A built-in field's label is 400 `INVALID_INPUT` on `label`.
2. **Built-in labels.** The labels a custom field may not repeat are listed per record type in the shared contract (`builtInFieldLabels`), so the form and the server check the same list.
3. **Audit.** Field changes are audited as §E lists: created, updated (old and new label, help text and required), archived, restored. Reordering fields is not audited. Option changes on a field's own list are audited as `option.*` with list `FIELD`.
4. **A field's options.** A pick list field's options form an option set of kind `FIELD`, edited with the option operations and the same rules as system lists. `listOptionSets` returns system lists only; fields carry their options.
5. **Restore and repeats, reading, order.** As D156: a restored field goes last; repeating archive or restore changes nothing; any member reads fields (`workspace.settings.read`). Move up and down buttons replace the mockup's drag handles.

**Status.** Accepted. Customization §G applies as written, with `FIELD_LABEL_EXISTS` added.

## D158 · Custom values: storage, errors, system creates and limits · 2026-12-22

**Context.** M14-C03 needs six details that Customization §E–§G leave open.

**Choice** (agent, under D84 and D151).
1. **Storage.** Each record keeps its values in `custom_values` (JSONB) keyed by field ID, so a key never has to be rewritten. The API reads and writes them keyed by field key.
2. **Errors.** A bad value is 400 `INVALID_INPUT` with `customFields.<key>` named, as every other field error in the product. §G's `VALIDATION_FAILED` is not used. `CUSTOM_FIELD_UNKNOWN` and `CUSTOM_FIELD_ARCHIVED` are used as §G names them.
3. **System creates.** Lead conversion and integration captures create records without custom values, and required custom fields do not block them. Member creates enforce required fields; an update may not clear a required value, but older records stay editable.
4. **Numbers.** NUMBER and MONEY values travel and are stored as decimal strings, like deal amounts.
5. **Size.** At most 64 KiB of values per record, checked by the API. A database check at 128 KiB is a backstop only.
6. **Tags.** Tags (`tag_ids`) arrive with M14-C05, not with values.

**Status.** Accepted. Customization §G applies as written, with `INVALID_INPUT` for value errors.

## D159 · Custom query descriptors and the spike S-A result · 2026-12-22

**Context.** M14-C04 makes custom fields filterable, sortable and showable. Its entry condition, spike S-A, measures 100,000 leads with 20 custom fields against the lead list budget (p95 under 300 ms).

**Choice** (agent, under D84 and D151).
1. **Descriptors.** Active custom fields are published after the built-in ones with key `custom.<key>` and source `CUSTOM`. Archived fields are not offered. Expressions are built in Customization from the field ID and type, and every value is bound as a parameter. Pick lists, multi-selects and yes/no match by JSONB containment (`@>`), which the GIN index serves.
2. **Types.** The query contract gains the type `number` (signed, up to 6 decimals). Yes/no is an enum with `true` and `false`. A multi-select offers "is any of" and "is not set". Lead source and lifecycle stage take their choices from the pick lists; lifecycle stage becomes a filter field on contacts and companies.
3. **Contract.** `pnpm api:diff` reports the added response enum values (`number`, `CUSTOM`) as breaking. Our web client is the only consumer and falls back to a text input for an unknown type, so they are accepted, as D156 did.
4. **Columns.** Lists show chosen custom columns from the address (`columns=a,b`, at most 20). A custom sort goes through the query operation, with the quick filters sent as one filter.
5. **Spike S-A: not met.** Results are in the review log. Two runs: with values, and the same fields without values. Without values, the Owner's plain list of about 90,000 visible leads is already over budget (p95 349 ms), and so is a sort by a custom field. Custom conditions cost about as much as built-in ones. The remaining cost is counting and sorting very large visible sets, so the spec's fallback, a typed side table, would not fix it. JSONB storage is kept, and the decision on large lists goes to the owner (readiness checklist item 22).

**Status.** Accepted for 1–4. Item 5 is open: AC-CFG-020 is not met.

## D160 · Tags · 2026-12-22

**Context.** M14-C05 builds tags (BR-CFG-009). The spec fixes names, the 20-per-record limit and the permission split. It leaves the colours, the workspace limit and some details open.

**Choice** (agent, under D84 and D151).
1. **Colours.** `GRAY`, `BLUE`, `TEAL`, `GREEN`, `AMBER`, `RED`, `PURPLE`, `PINK`, as tokens `--tag-*`. Six reuse the status tones; purple and pink are new. The colour is a decorative dot, and the name stays in ink text.
2. **Workspace limit.** 500 tags, archived ones included (`tagsPerWorkspace`, error `TAG_LIMIT`). `[OPEN]` until the owner sets it.
3. **No restore.** The spec lists no restore operation. An archived tag's name is free for a new tag.
4. **Record counts.** Settings shows how many records use each tag across the workspace. Only members with `tags.manage` get the counts; other members get `null`.
5. **Audit.** Owners audit a tag change as `tagIds: {old, new}`, holding tag IDs, never names.
6. **Filter.** The field `tags` offers "is any of" (array overlap) and "is not set"/"is set". Archived tags stay as choices, marked "(archived)".
7. **Settings.** Managers see Settings → Customization with the Tags section only.

**Status.** Accepted, except item 2, which stays `[OPEN]`.

## D161 · Saved views and default views · 2026-12-22

**Context.** M14-C06 builds saved views (BR-CFG-010 to BR-CFG-012). The spec leaves some wire and screen details open.

**Choice** (agent, under D84 and D151).
1. **Error code.** A filter, column or sort that the list refuses returns 400 `INVALID_FILTER`, the code the query operations already use, not the spec's `FILTER_INVALID`.
2. **Who sees what.** Members see their own views, workspace views, and team views of their own teams. That includes Owners and Admins. Owners and Admins may change or delete any shared view they can reach. Another member's private view reads as 404.
3. **Teams.** A team view goes with its team (`ON DELETE CASCADE`). A default view goes with its view.
4. **Revalidation.** A view needs attention when a field, column or sort is no longer offered, with a message naming the field's label. Archived options stay valid choices (BR-CFG-002), so they do not flag a view.
5. **Applying.** The query operations take `viewId`. The view's filter is joined with AND inside the viewer's scope, and its sort is used when the request has none. A view that needs attention adds nothing, and the response's `view` says so.
6. **Columns.** Stored as field keys (`custom.<key>`); lists show the custom ones.
7. **Audit.** Only shared views are audited, including a view that becomes shared or private. Updates record the changed keys and old and new names and visibility. Default views are not audited.
8. **Web.** The address key is `savedView` (deals already use `view=board`). Quick filters are saved as conditions. `savedView=all` keeps the built-in list when a default exists. A link naming only the view opens its filter, columns and sort. An unchanged view is sent as `viewId`.

**Status.** Accepted.

## D162 · CSV import: upload, parsing and mapping · 2026-12-22

**Context.** M15-C01 builds the upload and mapping steps of imports (BR-DAT-001 to BR-DAT-005). The spec leaves some details open and disagrees with the contracts on one rule.

**Choice** (agent, under D84 and D151).
1. **Dependency.** `busboy` 1.6.0 reads the multipart body in memory with hard limits (one file of 5 MiB, two parts). It is small, has no dependencies and is the parser Multer uses. The file never touches disk.
2. **Upload route.** A route marked `AcceptsMultipart` skips the pipeline's JSON check; Origin and CSRF still apply. The route refuses any other body itself, after authentication, so a refused body never hides a 401 or 404.
3. **File reasons.** `NO_ROWS` is added for a header without data rows. A cell over 10,000 characters is `MALFORMED_ROW` with its line. Rows must have the header's width; blank lines are skipped. A bare quote inside an unquoted cell is malformed (RFC 4180).
4. **Contact rule.** A contact import requires the last name and an email or phone, as the contracts and the contact form do (D62). The spec's "first or last name" is corrected.
5. **Fields offered.** Companies: name, domain, website, industry, phone, lifecycle stage, owner. Contacts: first and last name, email, phone, job title, company, lifecycle stage, owner. Leads: first and last name, company name, email, phone, source, owner. Plus active custom fields as `custom.<key>`. Address and tags are not importable yet.
6. **Default owner.** Only an Owner or Admin may name a member other than themselves; the member must be active (400 `OWNER_NOT_ALLOWED`). "Create missing companies" is for contact imports only (leads keep a company name, not a link), by an Owner or Admin.
7. **Who acts.** Only the creator maps a job. The creator, an Owner or an Admin may cancel. Another Manager's job reads as 404.
8. **Idempotency.** The stored response holds the job ID only, so staged personal data stays in the job and is purged with it.

**Status.** Accepted.

## D163 · CSV import: dry run, commit and purge · 2026-12-22

**Context.** M15-C02 builds the dry run, the commit, the issues file and the purge of imports (BR-DAT-006 to BR-DAT-010). The spec leaves the details below open.

**Choice** (agent, under D84 and D151).
1. **Row messages.** `import_rows.error_message` (≤500 characters) keeps the owner's own message for a refused row, so the review and the issues file say why. It is cleared with the cells.
2. **One batch at a time.** Each batch of 200 rows takes a transaction advisory lock per workspace and checks the job's status and version, so two workers never place the same rows. A stale or repeated job does nothing.
3. **Dry run.** Validation always restarts from row 1 and places each row in a savepoint that is rolled back, through the same owner code as the commit. Nothing is created, audited or sent to the outbox.
4. **Failures.** An unexpected commit error stops the job as `FAILED` with `INTERRUPTED`; the importer resumes it and created rows are not placed again. An importer deactivated during the commit fails it with `IMPORTER_INACTIVE` (audited `import.failed`); during the dry run the job is cancelled. Validating or committing with no ready row is 409 `NOTHING_TO_IMPORT`.
5. **Recovery.** A task every 5 minutes re-queues jobs left `VALIDATING` or `COMMITTING` for 10 minutes, as system job `import-recovery`.
6. **Matching.** Pick-list cells match an option's key or label, case ignored. A contact's company links by name among visible active companies; several matches give the warning `COMPANY_AMBIGUOUS` and no link.
7. **Purge.** `data-transfer.validated-jobs` cancels jobs left `VALIDATED` for 7 days; `data-transfer.staged-cells` clears cells and messages 7 days after a job ends, then the issues file is 410 `CELLS_PURGED`. The sweep is not audited; counts and the job stay.
8. **Result.** The result links to the record list without an import filter. No import-finished event is published yet.

**Status.** Accepted.

## D164 · CSV export: participants, streaming, stored files and limits · 2026-12-22

**Context.** M15-C03 builds list exports (BR-DAT-011 to BR-DAT-014) and erasure of export files. The spec leaves the limits `[OPEN]` and some details open.

**Choice** (agent, under D84 and D151).
1. **Participants.** Platform kind `export`. Leads, Contacts, Companies and Deals register one each. Each list's query was split into a shared plan, so an export uses exactly the list's conditions: filter or saved view, search, archived rule and sort inside the workspace and visibility scope. Columns are the list's published fields (at most 50, unique); any other is 400 `COLUMN_NOT_ALLOWED`. A filter the owner refuses keeps the owners' existing code, 400 `INVALID_FILTER` (the spec said `FILTER_INVALID`).
2. **Cells.** Member names instead of IDs. A company, pipeline or stage is named only when the member may see it, otherwise empty. Enum labels; several values joined with "; ". Instants in ISO 8601 with the workspace offset; dates as `YYYY-MM-DD`. One Currency column (the workspace currency) after the first amount. Labels count as cells, so formula neutralization applies to them too.
3. **Streaming.** Up to 5,000 rows are written page by page (100 rows per unit of work) into the response. The job is recorded `READY` without a file and audited before the first byte. A failure after the headers can only cut the file short.
4. **Stored files.** Past 5,000 rows a `RUNNING` job is queued (`data-transfer.export`). The worker writes the file to the Blob store without holding a unit of work, then sets `READY` with `expires_at`, and emits `data-transfer.export-ready`. A member who left or lost `data.export` fails it with `EXPORTER_INACTIVE`; any other failure with `INTERRUPTED`. The file is capped at 256 MiB as a technical limit.
5. **Limits.** `EXPORT_MAX_ROWS` (100,000; past it 400 `EXPORT_TOO_LARGE`), `EXPORT_PER_HOUR` (10 per member, counted on valid requests; past it 429) and `EXPORT_RETENTION_DAYS` (7). All are `[OPEN]` defaults from the spec until the owner sets them.
6. **Purge.** `data-transfer.export-files` deletes expired files and marks their jobs `EXPIRED`. Jobs still `RUNNING` after a day become `FAILED`. Files are deleted outside any transaction; not audited.
7. **Download.** For the creator only, rechecking `data.export` and active membership. Audited `export.downloaded`. Everyone else, and a file that is expired or missing, gets 404.
8. **Events.** The outbox type check now allows a hyphenated context (`data-transfer.*`), as the event catalogue already names it. `data-transfer.import-finished` is emitted with `import.committed`, replacing D163 item 8's "no event yet".
9. **Web.** An Export dialog on the four lists: count, columns preselected from the list, keyboard move up and down instead of dragging. A `/w/{ws}/exports` page lists the member's exports with downloads. The page header's actions now wrap at 320 px.

**Status.** Accepted.

## D165 · Bulk reassignment: job, participants, resume and the screen · 2026-12-22

**Context.** M16-C01 builds bulk reassignment (BR-TEN-031 to BR-TEN-033, AC-TEN-058 to 062 and 071). Some details are open or conflict with existing rules.

**Choice** (agent, under D84 and D151).
1. **Final leads never move.** BR-TEN-031 made "open only" optional for leads, but BR-LEA-013 says converted and disqualified leads keep their owner, and BR-TEN-032 says each participant applies its own assign rule. Leads therefore always move open only; `openOnly` applies to deals. Archived records never move.
2. **Who may receive.** Every built-in role may own every reassigned entity, so the "role may own" check refuses no one today. The target must be active, not the source, and within a Manager's teams (400 `TARGET_NOT_ALLOWED`). Tasks follow BR-ENG-013: a task whose record the new assignee cannot see stays and counts as skipped; reminders still scheduled are cancelled with reason `reassigned`.
3. **Order and batches.** Leads, contacts, companies, deals, then tasks, so a task can follow its record's new owner. Batches of 200 per unit of work. Each batch re-checks the actor (still holding `members.reassign`), the target and a Manager's scope, and stores its cursor with the moved and skipped counts in the same commit.
4. **States.** `QUEUED → RUNNING → COMPLETED`; `QUEUED` or `RUNNING → CANCELLED` (after the batch in progress, which holds the job row); `RUNNING → FAILED`. Failure codes: `ACTOR_INACTIVE`, `TARGET_INACTIVE`, `TARGET_NOT_ALLOWED`, `INTERRUPTED`. Each change bumps `version`; cancel and resume take `expectedVersion` (409 `VERSION_CONFLICT`, 409 `INVALID_TRANSITION` from the wrong state).
5. **Resume operation added.** `resumeReassignment` puts a `FAILED` job back to `QUEUED`; it continues from its cursors, so nothing moves twice. The spec named the transition but no operation. Resume re-checks the target.
6. **One job per source.** A partial unique index on the source while `QUEUED` or `RUNNING`; a concurrent second request gets 409 `JOB_RUNNING`.
7. **Skipped records.** Each participant selects candidates, then updates them with its conditions re-checked on the row as it is now. A record changed meanwhile is skipped and counted, not overwritten.
8. **Queue.** The job runs on the shared job queue as `tenancy.reassign`, not a queue of its own, because the queue registry has unrelated uncommitted local changes that this work must not touch. A recovery task every 5 minutes queues again any job left `QUEUED` or `RUNNING` for 10 minutes (system job `reassignment-recovery`). A batch that waits on a row lock longer than the pool's 5 s lock timeout fails the job with `INTERRUPTED`, which the member can resume.
9. **Visibility.** Owners and Admins see every job; a Manager sees the jobs they started (others are 404).
10. **Erasure.** Tenancy registers the erasure purger `tenancy.reassignments`, which deletes the workspace's jobs in batches before the memberships they reference.
11. **Web.** Settings → Members → member menu → Reassign records (`/settings/members/reassign?from=`). From, to, a preview count per kind, "Move only open deals", live progress per kind, cancel, resume, and recent reassignments. `?job=` keeps the progress view on reload.

**Status.** Accepted.


## D166 · Merge of contacts and companies: operations, undo window, retry and collapse · 2026-12-22

**Context.** M16-C02 builds merge (BR-CUS-022 to BR-CUS-027, AC-CUS-033 to 039). The undo window is `[OPEN]` and some details were left to the build.

**Choice** (agent, under D84 and D151).
1. **Operations per kind.** `previewContactMerge`, `previewCompanyMerge`, `mergeContacts`, `mergeCompanies`, `getMerge`, `undoMerge`. One operation ID per path keeps the contract and the generated client typed per kind.
2. **Undo window.** `MERGE_UNDO_HOURS`, 1–720, default 24, `[OPEN]` until the owner sets it. When it ends, the purge job deletes the move list and nulls the snapshot; the job row stays as history.
3. **Audit at start.** `contact.merged` / `company.merged` is written with the field resolution and the preview counts in the same commit that archives the loser; the job keeps the moved counts. No field values are audited.
4. **Retry, no resume endpoint.** A batch error marks the job `FAILED` (`INTERRUPTED`); the recovery job (every 5 minutes, system job `merge-recovery`) runs it again from its cursors until 5 attempts. Undo is refused until the job is `COMPLETED` (409 `MERGE_UNDO_CONFLICT`).
5. **Versions.** Each re-pointed row's version is bumped, so an edit made with an older copy conflicts, and undo sees any later change.
6. **Deal contacts.** When a deal already lists the survivor, the loser's row is deleted and recorded (primary flag, label); the survivor becomes primary if the loser was. Undo puts both back.
7. **Visibility.** Both records must be in the actor's scope (outside it: 404). Moved rows keep their own owners and visibility.
8. **Errors.** An ID of the other kind is 409 `MERGE_NOT_ALLOWED` with reason `DIFFERENT_KINDS`. Restoring a merged record is 409 `MERGED`. The survivor taking an email another active contact holds is 409 `EMAIL_IN_USE`.
9. **Erasure.** Customers registers the purger `customers.merges`; moves go with their job.
10. **Web.** "Merge…" in the record menu and on each duplicate hint in the edit form (the edit is dropped); the dialog, a progress and undo banner on the kept record, and a redirect from the merged one.

**Status.** Accepted.

## D167 · CAP-042 security review: findings applied to the departments, custom roles and sharing design · 2026-12-22

**Context.** D151 requires an independent security review of CAP-042 before M16-C03. A separate security-review agent reviewed the Tenancy W1 design against the current code. It found 4 High, 4 Medium and 2 Low issues (evidence in the [review log](review-log.md)). The main risk: about 15 role-name branches outside Tenancy would treat a new `CUSTOM` role like Owner or Admin.

**Choice** (agent, under D84 and D151; the restrictive option wherever the review left a choice).
1. **One scope per entity and access** (SEC-02, SEC-03; BR-TEN-038). Tenancy's `recordScope(actor, entity, READ | EDIT)` returns all, none or owners, plus shares from M16-C05. One compiler builds every owner condition. `memberScope(actor, permission)` decides who may be assigned, targeted or reported on, and shares never widen it. Combined reads apply each entity's own scope.
2. **No role-name branches outside Tenancy** (SEC-01). Every assignment, owner choice, task assignee and reassignment source or target check goes through `memberScope`. `pnpm architecture:check` refuses owner conditions and role-name comparisons outside Tenancy.
3. **Custom roles** (SEC-04, SEC-09; BR-TEN-035):
   - Grants come from an allow-list.
   - Only Owners and Admins create, edit, delete and assign custom roles, and an Admin only within their own grants.
   - Nobody changes their own role.
   - Grants are read in the request's transaction, never cached.
   - Invitations keep built-in roles only.
4. **Team and department scopes** (SEC-05; BR-TEN-034). `TEAM` means the teams the holder belongs to. `DEPARTMENT` means every team in the departments of those teams. Manager scope is unchanged. The department head grants nothing.
5. **Shares** (SEC-06, SEC-07; BR-TEN-037):
   - Creating a share needs `records.share` plus a role edit right on the record.
   - A share exposes the record's own fields, activities and tasks only.
   - A share ends on archive, merge, conversion, purge or reassignment, when the grantee or the sharer is deactivated, or when the team is deleted.
   - Creating a share locks the record row.
6. **Long jobs** (SEC-08). Exports re-resolve the actor and scope on each page, as imports and reassignment already do.
7. **Plan.** M16-C03 builds departments, the scope API and compiler in every module, and the removal of the role branches. M16-C04 builds custom roles (AC-TEN-063 moves there). M16-C05 builds shares. New criteria: AC-TEN-072 to AC-TEN-075. New threats: TM-198 and TM-199. TM-113 and TM-114 are raised to Medium until verified (SEC-10).

**`[OPEN]` for the owner.** The grantable allow-list, the department head granting nothing, and the share semantics: what a share exposes, and reassignment ending shares. M16-C05 still waits on the owner's confirmation of the share semantics.

**Status.** Accepted for the build. Each `[OPEN]` item is reversible by widening a rule.

## D168 · Departments and the scope API: build choices · 2026-12-22

**Context.** M16-C03 builds departments (BR-TEN-034) and the scope API of D167 in every module. Some details were left to the build.

**Choice** (agent, under D84 and D151).
1. **Scope keyed by permission.** `recordScope(actor, permission)` takes the permission the operation needs (`deals.read`, `contacts.update`, `companies.reassign`), not an entity and `READ`/`EDIT`. Each operation already names its permission, so archive, reassign and convert get their own scope with no mapping table. A role without the permission reaches nothing, not even its own records.
2. **Opaque scopes.** `RecordScope` and `MemberScope` are Tenancy classes, exported to other modules as types only. Modules call `condition(ownerColumn)` and `allows(id)`. They cannot build or read an owner list (`pnpm architecture:check`).
3. **A team moves in two steps.** A team is in at most one department. Adding a team that is already elsewhere is 409 `TEAM_IN_DEPARTMENT`; the user removes it there first. The web shows such a team, disabled, with "In <department>".
4. **Delete needs no version.** Deleting a department is refused with 409 `DEPARTMENT_HAS_TEAMS` while it has teams, so a stale view cannot drop teams. Edits carry `expectedVersion`, and `teamIds` is the whole set.
5. **Head.** The response carries `headMembershipId` and `headName` (both nullable). A head who left stays until changed.
6. **Exports re-read the member before each page** (SEC-08). A member who lost `data.export` or left fails the job with `EXPORTER_INACTIVE`.
7. **Erasure** of `departments` comes with the workspace purge rows in M11-C02, like the other W1 tables.

**Status.** Accepted.

## D169 · Custom roles: build choices · 2026-12-22

**Context.** M16-C04 builds custom roles (BR-TEN-034 to 036, D167). Some details were left to the build.

**Choice** (agent, under D84 and D151; the restrictive option wherever there was a choice).
1. **Grants travel with the actor.** The pipeline and `memberActor` read a custom role's grants in the request's own transaction. `can()` answers from them, and a `CUSTOM` role without grants holds nothing. A stored grant outside the catalogue is ignored.
2. **Scope reach.**
   - `TEAM`: the holder plus every member, in any status, of each team the holder belongs to.
   - `DEPARTMENT`: that, plus every member of every team in the departments of those teams. A holder whose teams have no department gets the `TEAM` reach.
   - `OWN`, and a grant without a scope: the holder's own records.
3. **Ceiling.** Scopes rank `OWN` < `TEAM` < `DEPARTMENT` < `ALL`. A grant must be on the allow-list, held by the caller, and no wider than the caller's own scope. The same check runs on create, edit, delete and assignment. Owners and Admins reach `ALL`, so today the ceiling binds only through the allow-list.
4. **Self and order.** Nobody gives themself a custom role or changes their own while holding one (403). An Admin moves members between Manager, Rep and custom roles. The last-Owner check still comes first.
5. **Deleting a role.** It is refused with 409 `ROLE_IN_USE` while an active member holds it. Deactivated holders, whose role cannot otherwise change, move to Rep, and the `role.deleted` audit entry lists them. A re-invited former holder gets the invitation's built-in role.
6. **Limit.** `CUSTOM_ROLES_MAX`, 1–200, default 20, `[OPEN]`. Over the limit: 409 `ROLE_LIMIT`.
7. **403 on reads.** Any workspace read can now answer 403, for a custom role without the permission. The 24 read operations that did not document 403 now do, and the security sweep requires 403 on every workspace operation.
8. **Web.**
   - Settings → Roles & permissions: built-in roles read-only, custom roles with grants grouped by area.
   - The editor offers one select per permission ("No", or a scope or "Yes"). A new role starts with the four basics a member needs to use the app (see settings, members, teams, pipelines).
   - Members → Change role lists the custom roles.
9. **Erasure** of `custom_roles` and `custom_role_grants` comes with the workspace purge in M11-C02, like departments.

**Status.** Accepted.

## D170 · Record sharing: build choices · 2026-12-22

**Context.** M16-C05 builds record shares (BR-TEN-037, BR-TEN-038). The semantics stay `[OPEN]` for the owner; the build takes the restrictive reading wherever there was a choice.

**Choice** (agent, under D84 and D151).
1. **Path.** `/{workspaceId}/shares/{entity}/{recordId}` and `…/{shareId}`, with `entity` one of `lead`, `contact`, `company`, `deal`. The specified `/{entity}/{recordId}/shares` would clash with the owners' own routes. Any other entity is 404.
2. **What a share widens.** Only the `*.read` scope (`READ` and `EDIT` shares) and the `*.update` scope (`EDIT` shares) of the four entities: lists, get, search, timeline, export and edits. Reports and the dashboard stay role-only, so a share never changes a figure. Conversion, import matching, merges and lead conditions also stay role-only.
3. **Refused, not hidden.** A command that the record's role scope does not reach (archive, reassign, convert, merge), on a record the caller can open, returns 403. A record the caller cannot open is still 404.
4. **Who shares.** `records.share` plus an edit right on the record through the role. The share list needs the same. The sharer, or anyone with `records.share` and that edit right, may end a share. A grantee is an active member other than the caller (400), or a team (404 when missing). Sharing again changes the access in place; the same access changes nothing and writes no audit entry.
5. **Closed records.** Archived, merged and converted records cannot be shared (409 `RECORD_CLOSED`). A converted lead counts as closed.
6. **End conditions.** Revoke; archive; merge (the loser only); conversion; a single or bulk owner change; the grantee or the sharer deactivated; team deletion (cascade). A restore does not bring a share back. Purge comes with M11-C02.
7. **Limit.** 50 shares per record (409 `SHARE_LIMIT`), counted under the record's share lock.
8. **Web.** "Share…" in the record header menu of leads, contacts, companies and deals, for holders of `records.share`, on open records. The dialog lists shares, adds a member or team with "Can view" or "Can edit" (default "Can view"), and ends shares.

**Status.** Accepted.

## D171 · Signal stream: build choices · 2026-12-22

**Context.** M17-C01 builds the signal stream (Platform §20, BR-PLT-015 to 017, D132). Some details were left to the build.

**Choice** (agent, under D84 and D151).
1. **Where it lives.** Platform holds `Signals.publish` and the per-process `SignalHub`. The route `GET /{workspaceId}/signals` (`openSignalStream`) is in Tenancy, behind the workspace pipeline with `members.read`, the permission every page already needs for `/me`.
2. **After commit only.** `publish` must run inside the unit of work it announces; the message goes to Redis pub/sub after commit and is never awaited. Outside a unit of work it is a programming error. A failed send is logged.
3. **Frames.** `signal` with `{topic, ids}` (at most 100 IDs), `resync` when the client comes back with `Last-Event-ID` or the Redis subscription reconnects, heartbeat comments, `retry: 5000`. Malformed messages on the channel are dropped.
4. **Checks.** Every 5 minutes the session and the membership are read again; a refusal (401, 404) closes the stream, an outage does not.
5. **Limits.** As proposed: 3 per member and workspace (the oldest closes), 1,000 per process (503 JSON), 25-second heartbeat, 30-minute lifetime. Measured: 1,000 streams about 40 MB, fan-out to 1,000 in 147 ms.
6. **Proxies.** `Cache-Control: no-store, no-transform` and `X-Accel-Buffering: no`; Caddy flushes event streams by itself, so the Caddyfiles do not change.
7. **First publishers.** Import jobs (validated, completed, failed, cancelled) and background exports (ready, failed) signal their creator. Notifications and conversations publish from M17-C03 and M18.
8. **Web.** One `EventSource` per workspace page in the app shell; `useSignal(topic, handler)` refetches. Polling stays as the fallback. A refused stream is retried after a normal request, which restores an expired session, with a backoff from 5 seconds to a minute.

**Status.** Accepted.

## D172 · Notifications: build choices · 2026-12-22

**Context.** M17-C03 builds in-app notifications (Notifications §E to §J, BR-NTF-001 to 007, D132). Some details were left to the build. M17-C02 (files) waits for the owner's scanner decision (spike S-E), so C03 was built first; it depends only on C01.

**Choice** (agent, under D84 and D151).
1. **Order.** M17-C03 before M17-C02. S-E results are recorded below; adding a ClamAV container is a new service process, which the owner decides (readiness item 24). M18-C01 to C06 do not need files and go ahead; M18-C07 waits for M17-C02.
2. **Events.** `leads.lead-assigned`, `sales.deal-assigned`, `engagement.task-assigned` and `integrations.connection-attention` (all v1) are emitted in the producer's transaction: create with an owner, assign, bulk reassignment (with `jobId`), lead capture, imports (the import's job ID), onboarding tasks, and a connection turning `ERROR` or `NEEDS_REAUTH`. The import and export events from M15 are now consumed.
3. **Fan-out in the worker.** One handler per event in the notifications module; the worker now loads it. Rows are unique per event and recipient; rows with a job ID upsert one row per recipient, kind and job, raising `itemCount` and making it unread again.
4. **Self rule.** The actor gets nothing, except for `IMPORT_FINISHED` and `EXPORT_READY`: those report the end of the recipient's own job, which is their point.
5. **Subjects.** Each owning module registers a notification-subject participant that names its records as the reader may see them now, with a link. Rows the reader can't see are left out of the page and the count.
6. **Count.** `unreadCount` counts the visible unread rows among the newest 500 (shown as "99+" on the bell).
7. **Cursor.** Bound to workspace and member; it keeps PostgreSQL's full timestamp text, so rows within one millisecond are neither skipped nor repeated.
8. **Preferences body.** `{preferences: [{kind, enabled}]}` instead of the spec's `{kind: enabled}` shorthand: one strict, listable shape. Kinds left out keep their setting.
9. **Retention.** `NOTIFICATION_READ_DAYS` (90) and `NOTIFICATION_UNREAD_DAYS` (180), 30 to 3,650. `[OPEN]` until the owner sets them (BR-NTF-005).
10. **Permission.** The routes need `members.read`, which every member holds; each read and write is limited to the caller's membership by the service and by a restrictive RLS policy.
11. **Web.** A bell in the header (count, panel with the 10 newest, mark all read, link to the page) and `/w/{id}/notifications` (Unread and All, preferences with switches; the mandatory kind is locked). Refetch on the `notifications` signal, polling every 60 seconds as the fallback. The app shell's one signal stream now wraps the header too.

**Spike S-E (TC-FIL-005), measured with clamav/clamav:1.4 on the local host:** ready after 25 s; about 1.01 GiB RAM; EICAR detected in 6 ms; median 23 ms for 1 MiB, 132 ms for 10 MiB, 350 ms for 25 MiB (worst 1.8 s). Target p95 under 60 s: met. Script: `scripts/spike-scanner.mjs`.

**Status.** Accepted. Choice 1 leaves the scanner decision to the owner.

## D173 · Conversations: mailboxes and inboxes build choices · 2026-12-22

**Context.** M18-C01 builds mailbox accounts, inboxes, their members and feeding mailboxes (Conversations BR-COM-001, 002, 017; Integrations BR-INT-018). Some details were left to the build. Verifying M17-C03 also found a worker gap.

**Choice** (agent, under D84 and D151).
1. **Personal connections.** `integration_connections` gains `scope` (`WORKSPACE`, `PERSONAL`) and `owner_membership_id`; a check ties an owner to `PERSONAL`. The OAuth state stores the scope; the callback reads it after consuming the state, so the consume function is unchanged. A mailbox provider must return the mailbox's address, or the callback fails with `PROVIDER_UNAVAILABLE`.
2. **One account per connection, in the same transaction.** Integrations calls `ConnectionListeners` when a connection is created or revoked; Conversations creates or marks the account and audits it. A listener, not an event: the account must exist when the member lands back on the page.
3. **Return addresses.** A personal mailbox returns to `/w/{id}/mailbox`, a shared one to Settings → Inboxes, with `?connected=` or `?error=`.
4. **Who sees accounts.** The account list shows members their own mailboxes, and Owners and Admins the shared ones. Owners and Admins see members' personal mailboxes only in Integrations, marked "Personal", where they can disconnect them (AC-INT-027). Settings → Inboxes therefore lists shared mailboxes only, unlike the mockup. The inbox mailbox picker offers the shared mailboxes and the caller's own (BR-COM-002), with a warning that the inbox's members will read it.
5. **Deactivation.** `tenancy.membership-deactivated` v1 is emitted with the deactivation. Integrations' consumer revokes the member's personal connections as SYSTEM; the listener marks their accounts disconnected. Conversations needs no consumer. Inbox membership rows stay for a return; views list active members only.
6. **Operations.** `listMailboxProviders` added for the connect button. `deleteInbox` takes no version, like departments. `INBOX_HAS_CONVERSATIONS` comes with conversations (M18-C02). Request bounds: 1,000 members and 100 mailboxes; no limit on the number of inboxes.
7. **Permissions.** `conversations.read`, `conversations.reply`, `mailbox.connect` (all roles), `inboxes.manage` (Owner, Admin), `templates.manage` (all but Rep). Custom roles may be granted all but `inboxes.manage`. Integrations connection views gain `scope`.
8. **Worker fix.** The worker did not load the Integrations, Acquisition and Data transfer modules, so import and export jobs, webhook lead capture and token revocation were queued but never ran outside tests (since M13 and M15). Fixed in 4ce625a; `worker-handlers.test.mjs` now checks the worker registers every job, event handler and participant the API does.
9. **Web.** Settings → Inboxes (inboxes with edit, members, mailboxes and delete; shared mailboxes with connect, pause, resume and disconnect) and "My mailbox" in the account menu, with a plain statement of what Folio keeps.

**Status.** Accepted.

## D174 · Conversations: inbound pipeline build choices · 2026-12-22

**Context.** M18-C02 builds the inbound pipeline with a fake adapter: resolution, threading, links, the unmatched list and sync state (Conversations BR-COM-003 to 005, 014). Some details were left to the build.

**Choice** (agent, under D84 and D151).
1. **Through the inbound ledger.** A sync job per account reads pages from the provider's adapter outside any transaction and puts each message in the ledger (source `communication.mail`, ID a hash of account and message). The ledger's processor stores the conversation, participants, message and automatic links in one unit of work. The cursor moves only after its page is in the ledger.
2. **Private mail is never written.** A personal mailbox's message is classified before the ledger write; a private one gets an empty ledger row. The processor resolves again; a message that has become private is refused `DISCARDED_PRIVATE` and its payload deleted at once (`InboundRejected` gains `discardPayload`).
3. **Notices only ask for a sync.** A mailbox provider's verified notice reaches the `mailbox` capability's consumer, which records the delivery and queues a sync. Nothing is taken from it. The per-provider hook now routes by the provider's category (`mailbox` or `lead-source`), and Acquisition ignores deliveries of other capabilities.
4. **Polling across workspaces.** A poll every 5 minutes queues a sync for every active account. It runs as system job `mailbox-sync`, which a new RLS policy lets read active channel accounts only.
5. **Reconciliation and history.** With no cursor, or a day after the last full read, a sync reads the last 30 days again (BR-COM-013, `[OPEN]` until the owner sets it). At most 20 pages per run.
6. **Failures.** A refused grant marks every connection of the grant `NEEDS_REAUTH` (new `AccessTokens.refused`); an outage records `SYNC_FAILED` on the connection. The account's `sync` shows the last success, the last error code (`GRANT_REFUSED`, `PROVIDER_UNAVAILABLE`, `NO_ADAPTER`, `CURSOR_INVALID`) and the lag in seconds.
7. **Bounds.** Plain text up to 192 KiB, marked truncated beyond, so a message fits one 256 KiB ledger row. When escaping or 500 named recipients still pass that, the text is cut, then names, then recipients beyond what fits are dropped: one message never stops a sync. Lookups take addresses in batches of 500. `body_html` stays null until sanitized rendering (M18-C07), where the 1 MiB limit applies.
8. **Columns.** `messages` gains `from_address`, `from_name`, `to_addresses` and `cc_addresses` (at most 500 together), so a message shows who it was between without its conversation's participants. `channel_sync_states` gains `last_error_at`.
9. **Links.** `linkConversation` and `unlinkConversation`, for `conversations.read`. Both the conversation and the record must be visible, or 404. The same record again answers its link with 200. Company suggestions match participants' domains exactly, among companies the reader sees. Until conversation scope (M18-C03), a conversation is visible to its mailbox's owner, Owners and Admins for shared mailboxes, its inbox's members, and readers of a linked record.
10. **Erasure order.** Conversations' purger removes messages, links, participants, conversations and sync states before inboxes and accounts. The Customers and Leads purgers (M11-C02) must run after `communication.workspace`, since links reference their records.

**Status.** Accepted.

## D175 · Conversations: scope, inbox and notes build choices · 2026-12-22

**Context.** M18-C03 builds the conversation scope, the inbox page, assignment, status, notes and "Create lead" (Conversations BR-COM-006, 007, 009, 011). Some details were left to the build.

**Choice** (agent, under D84 and D151).
1. **One scope in SQL.** `conversationScope` is one condition used by the list, counts, search, reads and links: own mailbox, inbox membership, shared mailboxes for holders of `inboxes.manage`, or a link to a visible record. Customers and Leads offer the visible IDs as subqueries, so each keeps its own visibility rule.
2. **Who works a conversation.** Members of its inbox, the owner of a personal mailbox, and holders of `inboxes.manage` for shared ones. Someone who sees it only through a linked record reads it and adds notes, but gets 403 on assign and status. The answer carries `canWork`.
3. **Assignees.** Active inbox members, or the personal mailbox's owner; anyone else is 400 `ASSIGNEE_NOT_ALLOWED`. Each change writes a history row, an audit entry and the event in one transaction.
4. **Round robin** goes by membership ID under a lock on the inbox row, so conversations arriving together go to different members.
5. **Two more operations.** `countConversations` for the view counts and `listConversationMessages` for messages before the latest 50. `status` in the list takes a comma list.
6. **Events.** `message-received` also carries `assigneeMembershipId` and `newConversation`; `conversation-assigned` carries `fromMembershipId` and `toMembershipId`. The first message of a new conversation sends no `CONVERSATION_REPLY`: the assignment already tells the assignee.
7. **Signals** go to the mailbox owner, the assignee, inbox members and holders of `inboxes.manage`. Someone who sees a conversation only through a link sees a change on the next load.
8. **Notes** are internal messages with an author. A database check refuses a note with a sending state or a provider message ID. The sending job's own refusal (AC-COM-013) is tested with M18-C04.
9. **Create lead** uses Leads' own create in the same transaction as the link, so neither exists without the other.
10. **Search** matches subject and participants until full-text search (M18-C07).
11. **Assignment policy.** The `conversation-assignment-policy` participant is defined when Automation registers one (M20).
12. **Web.** Views (Mine, Unassigned, Unmatched, All open, Closed), inbox and search are in the address. Below 1024 px the list and the conversation take turns; below 1600 px the details sit above the thread. The sidebar item shows no count: that would cost a query on every page.
13. **Migrations.** The runner's 5-second `lock_timeout` now starts after the advisory lock is held. Before, a second runner waiting its turn failed after 5 seconds.

**Status.** Accepted.

## D176 · Conversations: sending and templates build choices · 2026-12-22

**Context.** M18-C04 builds sending, retry, email templates and the composer (Conversations BR-COM-008, 010). Some details were left to the build.

**Choice** (agent, under D84 and D151).
1. **Port.** A mailbox adapter may offer `outbound.send`. It gets the message ID as its idempotency key, the Message-ID to use, and `retry`: when true, the adapter first looks the message up at the provider, since an earlier attempt may have arrived.
2. **One attempt per send.** A failure stays on the message as `FAILED` with a code until someone retries it; nothing retries by itself. A sweep each minute asks again only for lost jobs and for attempts older than 5 minutes, whose worker died.
3. **Checked twice.** The sender's right to the mailbox is checked when queued and again when sent. Managing inboxes does not allow sending: an Owner must belong to the inbox.
4. **The copy in Sent** joins the stored message by its Message-ID. If a provider replaces the Message-ID, the synced copy is removed when the send is recorded.
5. **Bounces.** A bounce makes an undelivered email `FAILED` with `BOUNCED`, which cannot be retried. No adapter reports deliveries or bounces yet.
6. **New email.** The new conversation is matched and assigned to its sender, and linked to the given record and to contacts and leads with these addresses.
7. **Limits** `[OPEN]` until the owner sets them: text up to 50,000 characters, subject up to 200.
8. **Operations.** `listSendingAccounts` added for the From field. `templateId` and `fileIds` are left out of the send inputs: a template's text is inserted before sending, and attachments come with M18-C07.
9. **Templates.** Every member keeps their own; shared ones need `templates.manage`. Rendering reads each text once, so a value that looks like a field is not filled. Members find them under My mailbox, Owners and Admins also in Settings → Inboxes; Managers have no access to that settings page.
10. **Plain text only.** Emails are sent as plain text. HTML writing is not in the first release (BR-COM-010).

**Status.** Accepted.

## D177 · Gmail: verification note and adapter · 2026-12-22

**Context.** M18-C05 adds the first real mailbox provider. Google's official documentation was read on 2026-12-22 ([provider note](integrations/providers/gmail.md)).

**Choice** (agent, under D84 and D151).
1. **Permissions.** `gmail.readonly` and `gmail.send`, both required. Reading is a restricted scope: Google's app review and a yearly security assessment are needed before customers connect. The owner decides that (readiness item 25).
2. **Push is optional.** With a Pub/Sub topic set on the server, Gmail's notices start a sync at once; without it the five-minute poll reads. The daily reconciliation renews the notices.
3. **A webhook verifier may be asynchronous**, because Pub/Sub signs with Google's published keys instead of a shared secret.
4. **Rate limits are not failures.** A reached limit (`ProviderThrottled`) pauses the sync for a minute and does not count against the connection's health.
5. **Long reads.** A reconciliation that needs more than one run goes on where it stopped. Before, every run began again, so a mailbox with more than 20 pages of recent mail never finished its first read.
6. **HTML-only email** becomes plain text through a single-pass reader, since the input is hostile.
7. **No Google library.** The API is plain HTTPS through the safe client, so no dependency is added.

**Status.** Accepted. Item 1 leaves Google's review to the owner.

## D178 · Microsoft 365: verification note and adapter · 2026-12-22

**Context.** M18-C06 adds Outlook mail through Microsoft Graph. Microsoft's official documentation was read on 2026-12-22 ([provider note](integrations/providers/microsoft.md)).

**Choice** (agent, under D84 and D151).
1. **Reading by time across all folders**, not delta queries. Delta works per folder, so mail that a rule files elsewhere would be missed. Each read starts 10 minutes earlier, for messages that appear late, and the cursor remembers what was taken.
2. **Least permission.** `Mail.Read` and `Mail.Send` without `Mail.ReadWrite`: Folio can never change or delete a member's mail. `sendMail` returns no ID, so the port's `externalId` is optional and the synced copy brings it.
3. **Address checks.** Microsoft checks the push address with an empty `POST`. The public intake answers it with the given text, only for a provider whose push is set up. A request with a body must still prove itself.
4. **No revoke.** Microsoft documents no way for an app to revoke a grant. Disconnecting removes the subscription and Folio's tokens; a member removes the grant in their Microsoft account.
5. **Provider code `microsoft`**, since codes allow letters only.

**Status.** Accepted. Publisher verification is the owner's (readiness item 26).

## D179 · Conversations: email HTML, merge and thread order · 2026-12-23

**Context.** M18-C07 is built in slices, because its attachments wait for the file scanner (readiness item 24). This covers the first two slices and a fault found on the way.

**Choice** (agent, under D84 and D151).
1. **Library.** `sanitize-html` 2.19.0 (MIT) cleans email HTML. Writing a sanitizer ourselves would be a known risk.
2. **Cleaned before it is stored**, also in the inbound ledger. Text and table markup and layout styles stay; classes, IDs, `url()` and positioning go. HTML over 1 MiB (`[OPEN]`), or that does not fit the ledger row when compressed, is left out and the text shows.
3. **Remote images** keep their address in Folio's own attribute. The document loads them only with `images=show`, over https.
4. **The frame** has no `allow-scripts`, and the document's own Content-Security-Policy runs nothing. `allow-same-origin` is set so the page can fit the frame's height; without scripts the email cannot use it.
5. **Emails stored before this** have no HTML and show their text. The daily reconciliation does not change them.
6. **Merge.** A merged contact's or company's conversation links move to the survivor. A conversation linked to both keeps one link, and undo restores both. The merge counts gain `CONVERSATIONS`.
7. **Thread order.** Messages of one mailbox are stored one at a time, and a message joins a reply to it that was stored first. Before, two messages of a new thread processed together could each start a conversation.

**Status.** Accepted.

## D180 · Conversations: emails on records, timelines and in search · 2026-12-23

**Context.** The last slices of M18-C07 that need no files (Conversations REQ-COM-006, 013; §F search, §J record tab).

**Choice** (agent, under D84 and D151).
1. **Deals.** Conversations link to people and companies, not to deals. A deal's Emails tab shows the conversations of its contacts. "New email" on a deal is linked through the address it is sent to.
2. **Emails tab.** The record's main column has two tabs, Activity and Emails. The route passes the emails in, so the record features do not depend on Conversations.
3. **Timeline.** Engagement defines the `timeline-source` kind; Conversations registers its emails. One page is cut from activities and emails together, in one order, with one cursor. The response gains `emails`. Notes stay in the inbox. A deal's timeline shows emails only of the lead it came from. BR-ENG-023 ("activities only") is amended: it settled that tasks stay in their own panel, which still holds, and D133 had already planned emails on timelines.
4. **Search.** `messages.search` holds the words of the subject and the first 100,000 characters, without language rules. It matches whole words; subjects, addresses and names still match in part. It has no index: under row security PostgreSQL cannot use one for this operator. Measure before a workspace holds very many emails.
5. **Header search** gains a "Conversations" group. Analytics now depends on Conversations.
6. **Erasure.** Conversations' purger already runs before inboxes and accounts. Customers and Leads have no purger of their own yet; M11-C02 must run theirs after it (D174 item 10).

**Status.** Accepted.

## D181 · Integrations: API keys · 2026-12-23

**Context.** M19-C01 builds the keys for the public API (Integrations REQ-INT-010, BR-INT-013 to 015).

**Choice** (agent, under D84 and D151).
1. **Prefix unique across workspaces**, not only within one. A request names no workspace until its key is found, so one prefix must mean one key. Row security shows the lookup that one row, for reading only.
2. **What a key may have:** the leads, contacts and companies permissions only (`leads.assign` included). A key with visibility `NONE` only creates: `*.read` and `*.update` with it are 400 `CEILING_NOT_ALLOWED`.
3. **The page asks per record type** (create, read, update) instead of the mockup's flat list with one "may read" switch, so a key can read contacts without reading leads. Visibility follows from the choice. Ticking Update ticks Read, because the answer to an update is the record.
4. **The same 401** also covers a workspace awaiting erasure.
5. **A key keeps working** when its creator leaves or changes role, as connections do (BR-INT-007).
6. **"Expires soon"** shows from 14 days before the end. Display only.
7. **Limit:** 20 active keys stays `[OPEN]` (proposed in the specification). Expired and revoked keys do not count. The billing entitlement `api_keys` applies once billing is built.

**Status.** Accepted.

## D182 · Integrations: public API v1 · 2026-12-23

**Context.** M19-C02 opens leads, contacts and companies to API keys (Integrations REQ-INT-012, BR-INT-014 to 017).

**Choice** (agent, under D84 and D151).
1. **A thin context, `public-api`,** authenticates the key and calls the owners' own services, so the rules are the same code as for members. The services accept a member or a delegated principal (`Caller`). The key is read again in the same transaction as the work.
2. **v1 has its own field list.** Members' names, the disqualification reason, conversion links and list totals are left out. Adding a field later is allowed; removing one is not.
3. **Owners.** A lead may name an active member when the key has `leads.assign`. No permission to assign contacts or companies is delegable, so naming an owner there is 403.
4. **An update needs read as well,** because it answers with the record.
5. **Repeats.** Idempotency keys gain the scope `API_KEY` (migration 0063). The stored answer holds the record's data for 24 hours, then the existing purge removes it.
6. **Limits.** 600 requests a minute per key, and twice that per address, counted before the key is looked at. Both refuse with 503 when Redis is away.
7. **Compatibility check of our own** instead of oasdiff, which accepts changes that v1 must not make. It compares with `published.json`, and in CI also with the version at the base revision, so editing that file cannot hide a change.
8. **`[OPEN]`** The notice period before a v2 replaces v1 (proposed 6 months).

**Status.** Accepted.

## D183 · Acquisition: web forms · 2026-12-23

**Context.** M19-C03 builds forms that Folio hosts and that become leads through capture sources (Acquisition BR-ACQ-013 to 018).

**Choice** (agent, under D84 and D151).
1. **The address is stored readable** beside its hash, as webhook addresses are: the builder shows the link whenever asked. It is public by nature and can be replaced.
2. **One lock.** The source's version guards the form too. Each save writes a form version and the mapping it stands for under the same number.
3. **No CORS and no per-target origins.** The page sends from Folio's own origin, also inside a frame, so `frame-ancestors` alone decides where a form works.
4. **Correctable and suspicious answers differ.** A wrong email is 400 with a message and the page stays usable. Suspected spam gets the normal answer and is stored without any values.
5. **One token, one lead.** The token's random part is the submission's ID, so double clicks and retries make one lead.
6. **What was accepted counts.** A submission taken while the form was active becomes a lead even if the form is paused, or a field archived, a moment later.
7. **A new form is complete** (name, email, phone, company; no consent; no sites), so it can be activated as it is.
8. **`connectionId` of a capture source can now be null.** `pnpm api:diff` reports it as breaking; the only client is our own web app, changed in the same step.
9. **The web server reads forms from the API itself** for the page and its framing policy, through the new `API_URL` (default: this machine). Both Compose files set it.
10. **Campaign values inside a frame** come from the frame's own address; the outer page's address is not visible to it. The builder's text speaks of the link only.

**Status.** Accepted.

## D184 · Acquisition: lead sources report · 2026-12-23

**Context.** M19-C04 builds the report of BR-ACQ-019.

**Choice** (agent, under D84 and D151).
1. **Permission `leads.read`.** The specification named `reports.read`, which the permission catalogue does not have. The report shows only leads, so the right to read leads decides. Reports appears in the menu for readers of deals or of leads, each with the tabs they may open.
2. **What counts.** Active leads that a capture source created, dated by when the submission was received. Test submissions, archived leads (BR-ANL-010) and leads added by hand, import or API do not count, and the page says so.
3. **Converted and disqualified are as of now**, as in the dashboard's lead conversion.
4. **At most 100 groups.** Campaign names come from visitors and have no bound. The totals cover all groups.
5. **Who owns what.** Leads offers its visible leads as a subquery, Acquisition joins them to its submissions, Analytics serves the result. No context reads another's table by name.

**Status.** Accepted.

## D185 · Leads: lead scoring · 2026-12-23

**Context.** M19-C05 builds BR-LEA-022 to BR-LEA-026.

**Choice** (agent, under D84 and D151).
1. **What is due is read from the lead.** A score stores the lead version it was made from; a lead whose version moved on is due. No write path has to remember scoring and no event is added.
2. **A periodic worker task, not a queue of its own.** Every 5 seconds, batches of 500, at most 10 per workspace in a round. A lead waits 10 seconds after its last change (BR-LEA-025). A rescoring keeps its cursor on the model, so it goes on after an interruption.
3. **Saving needs `expectedVersion`**, the latest version the author saw; 409 otherwise. A saved version cannot be changed or deleted by the application.
4. **A model has at least one rule and one band**, and band names differ ignoring case.
5. **Rules cannot use the score or its band**; such a score would never settle.
6. **Score and band are fields of the lead query**, for filters, sorting and saved views, once a model is active. The plain list operation is unchanged.
7. **Every lead that is not archived is scored**, also converted and disqualified ones.
8. **A rule that stops working** gives no points from the lead's next scoring; leads that do not change keep their score until then.
9. **An earlier version can be activated again.** There is no way to turn scoring off: `[OPEN]`, not in the specification.
10. **`scoring.manage`** is for Owner and Admin and cannot be given to a custom role.

**Status.** Accepted.

## D186 · Automation: rules and runs · 2026-12-23

**Context.** M20-C01 builds BR-AUT-001, 002, 004 to 008 and 014.

**Choice** (agent, under D84 and D151).
1. **Limits are settings** of the worker: depth 3, cooldown 60 seconds, 1,000 runs per workspace and 300 per rule an hour. `[OPEN]` until the owner confirms them. A rule's own share is checked first, so one busy rule pauses before it uses up the workspace's budget.
2. **Refused runs are kept** with a reason: `DEPTH_LIMIT`, `COOLDOWN`, `RATE_EXCEEDED`, `BUDGET_EXCEEDED`, `RULE_PAUSED`, `AUTHOR_INACTIVE`. Starting runs is one at a time per workspace, so two events cannot pass a limit together.
3. **Which record.** `task.completed` and `conversation.message-received` name the record type the rule acts on.
4. **Imports and bulk reassignments start no rules.** A conversion is its own trigger, not a status change.
5. **The ceiling must include reading the record.** A step beyond it is saved but fails when it runs, with `NOT_PERMITTED`.
6. **A rule pauses itself only while the failing version is still its current one.** Any Owner or Admin takes it over by saving it.
7. **Retries.** 5 tries, then `GAVE_UP`; 3 on a version conflict. By hand only for a failed run of an active rule. Steps already done are skipped.
8. **Pausing lets a run finish; disabling stops it** (`RULE_DISABLED`).
9. **Notes carry the rule's author as author, with the rule's name.** Tasks fall due at 23:59 of the day in the workspace time zone.
10. **`notify` needs no extra permission.** The record's name is added when read, and only if the reader can see the record.
11. **`automation.read` and `automation.manage`** cannot be given to a custom role.
12. **Audit entries carry the run** in a column of their own, not in `request_id`.
13. **The pause notification links to Settings → Automation**, a page that comes with M20-C03.

**Status.** Accepted.

## D187 · Automation: schedule triggers · 2026-12-23

**Context.** M20-C02 builds BR-AUT-003.

**Choice** (agent, under D84 and D151).
1. **Both triggers have a time of day.** The specification gave one only to `daily`; a date trigger also has to run at some time.
2. **Hourly limits do not apply to scheduled runs.** 300 runs an hour per rule would pause every rule that matches more records, and section K asks for 100,000. A schedule cannot loop, because a record runs once per day and rule version. What such a run causes counts as before. A limit on records per day is `[OPEN]`.
3. **Only matching records get a run**, so the history has no skipped entry for every other record. The condition is read again when the run starts.
4. **The time counts from the next one to come.** Activating or saving a rule never starts it at once. A new version starts a day of its own.
5. **Missed days run once**, for the latest day, when a worker is back.
6. **Own worker loop, not the job queue** (every 15 seconds, workspaces in turns of 50 runs), so a large rule does not delay runs that events start.
7. **Closed deals count too.** An author who wants open deals only adds that condition.
8. **While a workspace waits for its erasure** its schedules pass without runs.

**Status.** Accepted. Item 2 changes how BR-AUT-008 counts and is for the owner to confirm.

## D188 · Automation: trying a rule, run history and the screens · 2026-12-23

**Context.** M20-C03 builds BR-AUT-010, BR-AUT-011 and section J.

**Choice** (agent, under D84 and D151).
1. **The try takes the rule's content**, not a stored version: `POST automation-rules/dry-run` with `recordId`. A new or changed rule can be tried before it is saved.
2. **The steps are really done and then undone**, in one transaction that is always rolled back. The result shows what a run would meet, not a guess. Notices and events wait for a commit, so none leave.
3. **The steps are tried also when the record does not meet the condition.** For a date trigger the day itself is not checked; the page says so.
4. **At most 20 tries a minute** per member.
5. **Runs are kept 90 days** after they finish (`AUTOMATION_RUN_DAYS`, at least 30), then the daily purge deletes them with their steps. `[OPEN]` for the owner.
6. **The page suggests the permissions.** A new step brings the one it needs; one that no step needs goes. The author can untick any but reading, and is warned.
7. **Disabled rules are listed apart** and can be copied. Disabling is final.
8. **The run list shows the reason, not the steps.** Steps and "try again" are in the run's own dialog. The mockup had both in the row.

**Status.** Accepted.

## D189 · Lead routing · 2026-12-23

**Context.** M20-C04 builds BR-AUT-012 and BR-AUT-013.

**Choice** (agent, under D84 and D151).
1. **Leads asks, Automation answers.** Leads inserts the lead unassigned, asks the `assignment-policy` participant and sets the owner itself, before the audit entry and the events, in the same transaction. The API does not start without that participant.
2. **Order of choice.** The first matching rule with someone available decides; else that rule's own fallback; else the next rule; else the workspace fallback; else nobody.
3. **Available** means active and allowed to change leads. A save refuses to add anyone else. Someone who leaves later is passed over and shown, and stays in the rule until it is edited, so one former member never blocks changes to other rules. The same holds for a deleted team and a condition that stopped working.
4. **`FEWEST_OPEN` takes turns between equals**, and locks its turn row like `ROUND_ROBIN`, so simultaneous leads are spread.
5. **A condition that stops working matches no lead**, and the page says so. A lead is never refused because of routing.
6. **One list, one version.** Every change saves the whole list with `expectedVersion`. The version is on `routing_settings`, not on each rule. At most 50 rules and 100 members per rule (`[OPEN]`).
7. **An integration or API key needs `leads.assign`** to ask for routing, whatever routing finds.
8. **The step `assign-owner` accepts `ROUTING`.** If routing finds nobody, the lead keeps its owner.
9. **A source has `ownerSetting`** `MEMBER` or `ROUTING`. Naming a default owner returns it to `MEMBER`; sending both is a 400.
10. **The test uses the saved rules** and takes no turn; 20 a minute per member.
11. **Buttons, not dragging, change the order**, so that one way works with keyboard, touch and pointer. The mockup had a drag handle.

**Status.** Accepted.

## D190 · Limits belong to the plan; gaps in the billing design closed · 2026-12-23

**Context.** The owner asked that limits follow the subscription and package, then asked for a check of the design and left the open points to the agent. The check found six gaps in D140.

**Choice** (owner's direction for item 1; the rest by the agent, under D84).
1. **Product limits are entitlements of the plan.** `automation_runs_hour` and `automation_history_days` join the closed key list. This replaces the fixed values of D186 and D188 for customers; the worker settings stay as an upper bound.
2. **Technical safety limits stay the same for every plan**: email size, 100 members per routing rule, runs per rule.
3. **A smaller plan never removes anything.** Existing members, rules and keys keep working; adding more is refused. A shorter run history starts 30 days later.
4. **Seats are checked again** on accepting an invitation and on reactivation, under a lock.
5. **Background work pauses in a read-only workspace** and continues after payment.
6. **Workspaces from before billing** get a full trial when billing is switched on.
7. **Two state changes added**: trial over without payment, and an undone cancellation.
8. **Samples until the owner sets prices**: Starter, Growth and Business; trial and grace of 14 days.

**Alternatives.** Fixed limits for everyone (simpler, nothing to sell); suspending members above the limit after a downgrade (stricter, but takes access away without a choice).

**Not decided, for the owner.** Real names, prices and values; a limit on the number of records (none now); the payment provider, which depends on the country the business is registered in; tax.

**Order.** M24-C01 moves before M11-C02 (changes D151 item 2 for the order only).

**Status.** Accepted.

## D191 · Plans, trial, limits and the read-only lock · 2026-12-23

**Context.** M24-C01 builds BR-BIL-001 to 006, 011 and 012 with the sample plans. The owner approved the start.

**Choice** (agent, under D84 and D190).
1. **Billing is off by default** (`BILLING_ENABLED`). Nobody can pay before M24-C02, so switching it on for customers now would lock them out when the trial ends. The process does not start when it is on without a default plan.
2. **Plans come from a file** with `pnpm billing:plans`, run as the migration role; the application can only read them. A plan that leaves the file is kept for the workspaces that have it.
3. **New error code `PLAN_LIMIT`** in place of the 402 `LIMIT_REACHED` of the design. That code already exists as a 409 for fixed limits.
4. **Seats** are the smaller of the plan's and the subscription's number.
5. **The lock holds as soon as the date has passed.** The worker writes the state up to five minutes later; the refusal does not wait for it.
6. **A 403 comes before the 402**: someone without the permission does not learn about the lock.
7. **What works while locked**: all reads, exports, the erasure request, and requests that change nothing (searches, reports, previews, tests; 15 operations marked `@WorksWhenLocked()`).
8. **Public addresses of a locked workspace answer 404**, as for an unknown address. The public API reads, and refuses writes with 402.
9. **With billing on, the plan's numbers replace** the 20-key limit, `AUTOMATION_RUNS_PER_HOUR` and `AUTOMATION_RUN_DAYS`. This changes D190 item 1, where the settings stayed an upper bound: a plan with 5,000 runs could never get them.
10. **Left to M24-C02**: provider IDs, `billing_events`, and the settings in the release stack.

**For the owner to confirm.** While locked, protective actions (revoking an API key, disconnecting a mailbox, deactivating a member) are refused too, as BR-BIL-004 says. Recommended: allow these.

**Status.** Accepted.

## D192 · Stripe; protective actions in a locked workspace · 2026-12-23

**Context.** The owner answered two questions from D191.

**Choice** (owner).
1. **Protective actions work while a workspace is locked.** These are the ones that only take access away: revoke an API key, disconnect a connection or a mailbox, withdraw an invitation, end a share, deactivate a member. Changing a role is still refused, because it can give access (agent's reading).
2. **Stripe is the payment provider** for Folio's own subscriptions.

**Still open.** The country the business is registered in: Stripe opens live accounts only in the countries it supports. M24-C02 can be built and tested in Stripe's test mode without it.

**Status.** Accepted.

## D193 · Workspace erasure as built · 2026-12-23

**Context.** M11-C02 builds Platform §10. The specification left some of this open.

**Choice** (agent, under D84).
1. **Rights follow the ledger.** The new role `folio_erasure` can read and delete only the workspace named in the transaction, and only while its ledger entry is open. A new table with a workspace needs the same policy and grant; a test fails without them.
2. **The order is not a list.** Each purger names what must go before it; the workspace itself is marked to go last.
3. **One job per workspace, and an hourly check** instead of a daily one, so a lost job costs an hour.
4. **The check at the end reads the database catalog**, so a table that nobody thought of is found, not missed.
5. **The file is written before the ledger is closed.** A stop in between repeats only that.
6. **A stop for a release uses up no attempt.**
7. **A restore replaces the whole schema.** `pg_restore --clean` leaves tables that an older backup does not know, and the next migration would then find them in its way. `restore.sh` now removes everything first, in the same transaction.
8. **Three new indexes** (merged contacts, merged companies, converted deals). Without them, the time to erase grew with the square of the workspace: 200,000 rows took 249 s, now 22 to 60 s depending on what else the machine does.

**Needed on existing databases.** Set `ERASURE_DB_PASSWORD` and run `erasure-role.sql` once before migrating ([README](../README.md#troubleshooting), [release](../infrastructure/release/README.md#releasing-a-new-version)).

**Still open.** The waiting period (W10; 30 days until decided) and an off-site place for backups (D08).

**Status.** Accepted.

## D194 · Payment through Stripe as built · 2026-12-23

**Context.** M24-C02 builds BR-BIL-007 and 008 in Stripe's test mode. Facts about Stripe are in the [provider note](integrations/providers/stripe.md).

**Choice** (agent, under D84 and D192).
1. **An event only says "look again".** Folio reads the subscription from Stripe and works out the changes from that. Lost, repeated and late events need no rules of their own.
2. **An answer that was overtaken is dropped** (the subscription's version moved meanwhile) and asked for again.
3. **The worker asks within 15 seconds** of an event, and every hour about periods that ended without one.
4. **Stripe's keys are server settings, not vault entries.** Changes BR-BIL-008: the vault seals secrets of one workspace.
5. **The webhook is `/hooks/billing`**, not `/webhooks/billing`: the proxy already limits `/hooks/*`. It answers 400 for a bad signature (AC-BIL-005), where other public endpoints answer 404, because its address is no secret.
6. **No Stripe library.** Eight requests through the safe HTTP client do not need one.
7. **Real money needs three things**: a live key, which only production accepts; plans that are not samples; and both keys. Otherwise the server does not start or the plan cannot be bought.
8. **One subscription at a time.** A checkout closes open ones first and is refused while a subscription runs; changes go through the portal.
9. **Erasure deletes the customer at Stripe**, which ends the subscription at once.
10. **Plans get `providerPriceId`** in the plan file.

**Still open.** A run against a real test account; prices, tax and country of registration before live mode.

**Status.** Accepted.

## D195 · Billing page, banners and notices as built · 2026-12-23

**Context.** M24-C03 builds BR-BIL-009 and 010 (AC-BIL-012 to 014).

**Choice** (agent, under D84).
1. **"3 days before lock" counts for every reason**: a trial, a missing payment and a canceled subscription. A trial therefore gets two emails, 7 and 3 days before its end.
2. **Once for each deadline.** The subscription stores the deadline it announced. A deadline that moves is announced again. A trial found late gets the more urgent email only; a grace period of 3 days or less gets the payment email only.
3. **One event for each Owner**, checked again when the email is sent. Nobody is told about something that was paid meanwhile.
4. **Banners stand above every page** for Owners and Admins; Owners also get the button.
5. **Every member learns that the workspace is read-only.** `getMyMembership` gains `billingEnabled` and `readOnly`. Without them a Rep would meet refusals with no reason, and the app would ask for billing on servers that have none.
6. **"Choose a plan" until a subscription runs, then "Manage payment"**: the provider's portal changes plan, seats and card, and cancels.
7. **After paying, the page waits** for the provider's confirmation, up to 2 minutes, and offers no second payment meanwhile.

**Corrected from M24-C02.** Stripe sent people back to `/workspaces/…/settings/billing`, an address without a page; it is `/w/…/settings/billing`. The web server did not pass `/api/v1/billing/plans` on to the API.

**Still open.** Prices, trial and grace length, tax and country (readiness 21); a run against a real Stripe test account.

**Status.** Accepted.

## D196 · Product catalog as built · 2026-12-23

**Context.** M21-C01 builds BR-SOP-001 (AC-SOP-001, 002, 014).

**Choice** (agent, under D84).
1. **Reading needs `workspace.settings.read`.** Every built-in role has it. A custom role needs it for the catalog, as it already does for the currency. `products.manage` (Owner, Admin) cannot be granted to a custom role.
2. **`active` means "offered in new quotes"** and is separate from archiving. The API has it; the page gets the control with quotes (M21-C02), because until then it would do nothing.
3. **An archived product keeps its SKU.** Using it again gives 409 `SKU_EXISTS` with a message on the SKU field.
4. **No page for one product.** Its name opens the edit form for Owners and Admins, and read-only details for others.
5. **Differences from the mockup:** SKU has its own column; Active, Archived and All are one switch; row actions sit in a menu, as in the other lists.

**Still open.** The workspace currency can change until the first deal; prices then keep their numbers. The part of AC-SOP-002 about quote lines and the picker is tested with quotes (M21-C02).

**Status.** Accepted.

## D197 · Quotes as built · 2026-12-23

**Context.** M21-C02 builds BR-SOP-002 to 006 and 009 (AC-SOP-003 to 007, 015).

**Choice** (agent, under D84).
1. **The number is given when the quote is created**, as BR-SOP-006 says. The API table said "at sending" and is corrected.
2. **One draft and one sent version per number.** The sent version can still be answered while its successor is written. An acceptance blocks sending the draft; a decline or expiry does not.
3. **An empty quote cannot be sent.** Quotes of an archived deal cannot be changed or answered.
4. **The database also refuses changes to a sent quote**, by triggers on quotes and lines.
5. **No `superseded_by_id`.** The versions of a number already show what replaced what. `pdf_file_id` comes with the PDF (M21-C03).
6. **Numbers**: prefix of 1 to 10 characters, at least 4 digits, a new count each year. The prefix is carried into the new year. It is set under Settings → Quotes by Owners and Admins.
7. **Expiry runs every 5 minutes** by the workspace's time zone. An answer after the last day is refused even before that run.
8. **Sales gains `setAmount` and `assertEditable`** in its public interface. Quotes never write to deal tables.
9. **The event names the deal's owner at that moment**, so Notifications needs no call back into Sales.
10. **Products** get the "Offer in new quotes" control announced in D196.

**Still open.** A draft quote cannot be deleted, because no rule says so. The 30 days of validity and the prefix `Q-` are proposals (readiness 17). Moving a quote's contact when contacts are merged comes with M21-C04.

**Status.** Accepted.

## D198 · Sales targets as built · 2026-12-23

**Context.** M21-C04 builds BR-SOP-011 to 013 (AC-SOP-011 to 013, 016).

**Choice** (agent, under D84).
1. **One read gives targets and attainment.** `listTargets` replaces the planned `getTargetAttainment`. `updateTarget` is new and changes only the amount.
2. **A period is one value**, `2026-Q4` or `2026-12`. Without it, the current quarter of the workspace is shown.
3. **What was won comes from Sales** (`wonByOwner`), not from Analytics as the specification said. It counts as the dashboard does: closing amounts, present owner, no archived deals.
4. **A Manager needs a team they manage.** Without one they set no target, not even their own, but see their own.
5. **A custom role sees its own targets** if it can read deals, even with a grant on all deals. `targets.manage` cannot be granted.
6. **New targets are for active members.** A member who leaves keeps theirs, and their won deals still count for them. Deleting a team removes its targets.
7. **Merging contacts moves sent quotes too.** Only the contact changes; lines, total and dates stay.

**Still open.** Nothing new.

**Status.** Accepted.

## D199 · Files on records as built, with ClamAV · 2026-12-23

**Context.** M17-C02 builds [Files](modules/files/specification.md) (BR-FIL-001 to 008, D132). Spike S-E is measured in D172.

**Choice of the owner, 2026-12-23.** The malware scanner is ClamAV in a container on the same host. This closes readiness item 24.

**Choice** (agent, under D84).
1. **Limits are settings, `[OPEN]`:** 25 MiB for one file, 5 GiB for one workspace. When a plan applies, its storage number replaces the 5 GiB.
2. **Without a scanner or a file store files are not offered.** The page says so.
3. **The row comes before the bytes** (`UPLOADING`). A sweep every minute removes broken uploads after an hour, retries scans and deletions, and drops infected entries after 30 days.
4. **Who may change a file:** whoever may edit the record, and the uploader (REQ-FIL-004 over the narrower BR-FIL-008).
5. **Archived records:** files can be read, not changed. Owners and Admins may delete them.
6. **A new name keeps the type of its ending,** so a PDF cannot be renamed to `.txt`.
7. **Text files** with control bytes or web page markup are refused.
8. **`Files.register` became two steps:** `store` checks and keeps the bytes, `register` attaches them in the caller's transaction.
9. **Files are a tab** beside Activity and Emails, as a list with a status, not the table of the mockup: the column is narrow.
10. **Release stack:** ClamAV gets at most 1.5 GiB, so the server needs about 4 GiB. It starts as root and then runs as its own user. Nothing waits for it: when it is away, files stay "Checking…" or fail their check.
11. **The network rule** (BR-PLT-009, a list in `tests/architecture.test.mjs`) names the scanner adapter as an exception: it is not HTTP and calls only the operator's address.

**Still open.** The two limits. Staging has 1 GiB of memory, too little for ClamAV.

**Status.** Accepted.

## D200 · Email attachments as built · 2026-12-23

**Context.** M18-C07 builds the rest of [Conversations](modules/conversations/specification.md): BR-COM-015 and the attachment part of AC-COM-022, on top of Files (D199).

**Choice** (agent, under D84).
1. **An email owns its files.** Each attachment has its own file with the parent `MESSAGE`. A file chosen from a record is copied, so the email keeps what was sent. Copies count as storage.
2. **`attachmentIds` replaces the planned `fileIds`.** A file is first added to the draft (upload or copy), checked, and then named in the send.
3. **Only clean files are sent.** Until the check ends, the composer says so and holds the email back.
4. **Limits:** 20 files per email. All files of one email together: 18 MiB through Gmail, 2 MiB through Microsoft 365. A larger Microsoft limit needs `Mail.ReadWrite`, which would let Folio change a member's mail. A received email shows its first 50 files.
5. **Received files** are fetched by a job, 5 attempts over about 75 minutes. A paused mailbox or a slow provider costs no attempt. After that a member may ask again.
6. **What Folio does not keep stays listed with the reason:** type, size, full storage, malware, not available.
7. **Private mail:** nothing about the files of an email that is not kept is asked for or stored.
8. **Deleting:** Owners and Admins may delete a file from an email. Its name stays, and the mailbox keeps its copy.
9. **Files of an email never sent** go after 24 hours.
10. **Files to choose from** are those of the conversation's linked records, or of the record (deals too) whose page is open.

**Still open.** The exact send limits of Gmail and Microsoft are to be checked with real accounts (provider notes).

**Status.** Accepted.

## D201 · Quote PDFs and share links as built, spike S-B · 2026-12-23

**Context.** M21-C03 builds BR-SOP-007 and BR-SOP-008 of [Sales operations](modules/sales-operations/specification.md). Spike S-B had to choose the PDF engine first.

**Spike S-B.** Production image, 1 CPU, no network, start of the process included.

| Engine | 50 lines, median / worst | 200 lines, median / worst | Memory | Added to image | Text |
|---|---|---|---|---|---|
| **Typst** 0.7.0 (Apache-2.0) | 200 / 316 ms | 311 / 334 ms | 93 to 110 MiB | 50 MB | Right in every script tried |
| pdfkit 0.21.0 | 911 / 1,263 ms | 1,143 / 1,333 ms | 75 to 77 MiB | Small | Arabic in the wrong order |
| Chromium | 1,792 / 2,716 ms | 2,217 / 2,402 ms | About 401 MiB | 1.2 GB | Right |

As built, in the worker's limit of 448 MiB (`scripts/spike-pdf.mjs`, 10 rounds): 50 lines 256 / 264 ms and 92 MiB; 200 lines 390 / 511 ms and 106 MiB; Chinese and Japanese 311 / 336 ms and 133 MiB.

**Choice** (agent, under D84).
1. **Typst**, a new production dependency. Each PDF gets its own process, one at a time, 30 seconds at most, with no credentials.
2. **Failures are retried** without an end, at most hourly. The quote page says when a PDF is late.
3. **Fonts are in the repository** (Noto and IBM Plex, OFL). Chinese and Japanese fonts are only in the server image. A character without a font prints as a box.
4. **PDFs are not scanned**, because Folio makes them. The copy added to an email is, like any upload.
5. **Links** are made for sent, accepted and declined quotes. A draft must be marked sent first. At most 5 work at once.
6. **Default and latest expiry** are the valid-until date plus 30 days.
7. **An existing link keeps opening** after its quote expired or was replaced, and the page says so.
8. **The address is shown once** and only its hash is kept. Caddy leaves it out of its logs.
9. **A workspace locked for billing or waiting for erasure** answers its links with the same 404 as unknown ones.
10. **The PDF is frozen** when the quote is sent. The shared page shows current names.
11. **Email:** the composer offers the PDFs of the record's sent and accepted quotes. "Email…" on a quote starts one to its contact with the PDF attached.
12. **Without a file store** (staging) there are no PDFs, and links still work.
13. **Page:** A4, with English date and number formats.

**Still open.** The 30 days after valid-until (item 6), to be confirmed by the owner. Letter-size pages for US customers.

**Status.** Accepted.

## D202 · Security review of the post-MVP boundaries, and what it changed · 2026-12-24

**Context.** M22-C01. Four fresh reviewers read the code of every boundary added since the MVP ([threat model](architecture/threat-model.md) §3f to §3p and §3r) without changing it. Each finding was checked in the code before a fix. No path from one workspace to another was found.

**Confirmed by the owner.** A quote's link stops at most 30 days after the quote's valid-until date (D201, item 6).

**Fixed** (agent, under D84). Each has a test.

| Finding | Severity | Now |
|---|---|---|
| Page requests with large bodies fill the web server's memory | High | Caddy passes only GET and HEAD without a body to it |
| Bodies that never end fill the API's memory before sign-in | Medium | 15 seconds per body, 30 unfinished per address |
| One visitor uses up the limit of all forms and quote pages | Medium | Limits count the visitor, not the web server |
| Forged requests use up a provider's shared limit | Medium | Only verified requests count |
| Tasks could be changed by members who may only view the record | Medium | Edit rights on the record, else 403 |
| Imports ignored the right to create the records, and its loss | Medium | Asked at every step and batch |
| A quoted name could pass as a known sender | Medium | Only the real address counts |
| Files beyond the scanner's limits passed as clean | Medium | They count as not scanned |
| Saving a scheduled rule again repeated its day; one workspace could hold up the others | Medium | Once per record and day; workspaces take turns |
| A workspace waiting for erasure went on syncing, sending and running rules | Medium | Background work waits, and continues if the erasure is called off |
| Checkout for fewer seats than active members | Medium | 400 |
| One connection's delivery ID hid another's | Low | Unique per connection (migration 0082) |
| Undo of a merge, and changes to a shared view, after losing the right | Low | 403 |
| Outlook mail forged in the mailbox's own name counted as sent | Low | Counts as received |

**Not fixed: needs the owner** ([readiness](governance/readiness-checklist.md#4-owner-decisions-in-the-order-they-block) items 27 to 30). Conversations that open through a matching address (**High**), API keys of people who left, what a dry run reveals, seats reduced at Stripe.

**Accepted for now, in the order to pick up.**
1. ClamAV reads only the first 100 MB of one packed part and does not report it.
2. If Stripe is down while a workspace is erased, its subscription may go on. The log tells the operator.
3. A second import of a workspace that waits more than 5 seconds for the first fails as `INTERRUPTED` and must be resumed by hand.
4. The delivery ID of a custom webhook is not signed: whoever copies a request can send it again under another ID for 5 minutes. Dropping equal requests was built and taken out, because it also lost real submissions with equal content in the same second. The fix is a second signature version that covers the ID.
5. Hardening: IPv6 limits per /64, a limit on `GET /hooks/p/…`, relative links in emails, a warning on failed sender authentication, start-up failure of a production worker without a file store.

**Status.** Accepted, except the four owner decisions.

## D203 · Private mail: what a personal mailbox matches, and what a new record opens · 2026-12-24

**Context.** D202, readiness item 27 (High). Making a record with someone's address opened that person's conversation to the record's owner, and made a colleague's private mail from that address be kept. The owner approved the recommended rule on 2026-12-24.

**Decision.**
1. A personal mailbox matches only contacts and leads its owner can see, for mail received, sent, and sent from Folio. Anything else is discarded without being stored, as before.
2. Only a new conversation is linked by itself. An existing one, of a personal or a shared mailbox, never gains a link by itself: a matching record is a suggestion.
3. The suggestion shows only to someone who can already read the conversation and see the record. Linking it is their choice, as with any manual link.

**Consequences.** Colleagues see less history by themselves. A link removed by hand no longer comes back with the next message. A conversation from an unknown sender stays unmatched until someone links it. `getConversation` gains `suggestedPeople`. No migration; existing links stay.

**What remains.** An owner of a mailbox who sees every record, such as an Owner or Admin, matches every record. A new conversation with that person then opens to whoever can see the record.

**Status.** Accepted.

## D204 · What the load tests changed: no JIT, an index for conversations, a queue for imports · 2026-12-24

**Context.** M22-C02. Two targets failed by a wide margin and one fault appeared ([review log](review-log.md)). Conversation lists took 0.6 to 1.0 s on 100,000 conversations (target 200 ms); about 0.6 s of that was PostgreSQL compiling the query. Imports waiting for another one of their workspace held the worker's job slots and database connections; a notification then took over a minute.

**Decision** (agent, under D84).
1. **JIT is off** for every connection of the application. The planner overrates the cost of queries with row security and visibility rules, and compiles short ones.
2. **New index** on conversations by newest activity (migration 0083, additive).
3. **Imports have a queue of their own**, `long-jobs`, with 2 slots. It carries out the separate queue that Data transfer §K asks for.
4. **An import that has not begun steps aside** while another one of its workspace works, and asks again every 5 seconds. One that has begun waits, since starting over would lose its work.

**Consequences.** Two imports run at once in the whole installation; more wait. One very slow report could have gained from JIT; none of the measured ones does. Item 3 of D202's accepted list is solved.

**Not met, and left open** ([readiness](governance/readiness-checklist.md#4-owner-decisions-in-the-order-they-block) items 31 and 32): checking and committing 10,000 import rows, and the header's search with 200,000 emails.

**Status.** Accepted, except the two open items.

## D205 · Platform admin: full specification after the prototype · 2026-12-24

**Context.** CAP-037 was a charter only (D24 G4, D37). A prototype of the whole portal exists. The owner asked for a full specification that follows it, and a task list, before anything is built.

**Decision.**
1. The [operator console](modules/operator-console/specification.md) covers every page of the prototype: 26 requirements, 110 criteria, [screens](modules/operator-console/screens.md). CAP-037 grows from "suspend workspace, aggregate counts" to that scope.
2. **It stays outside customer data**: own accounts with a mandatory code, own address and web app, and a database role without rights on customer records. Support access is read only, has closed scopes and needs the Owner's approval.
3. **Business = workspace.** The level above the workspace that the prototype draws is not added.
4. Plan versions, coupons and refunds extend Billing; flags, settings and system emails extend Platform; suspension extends Tenancy; user status extends Identity. Their documents change with the chore that builds each part.
5. Milestone M34 in five phases, 20 chores. First version: phase 1, before real customers.
6. The recommended answers to O1 to O10 in the specification's section N apply.

**Alternatives.** Pages inside the CRM's web app: less work, but puts the most powerful sessions beside customers' ones. Server commands and Stripe's dashboard only: enough for a handful of customers, no roles or overview.

**Consequences.** A third web surface to host and a new database role; auth, tenancy and billing get additive changes. The standing approval (D84, D150) does not cover M34.

**Status.** Accepted by the owner on 2026-12-24. Open: the start of building, the drawings (O10) and retention (O9, W10).

## D206 · How the operator console is separated and signed in to · 2026-12-24

**Context.** M34-C01. The specification asks for an address, accounts and a database role of the console's own, and leaves the means open.

**Decision** (agent; phase 1 ordered by the owner).
1. **A port of its own** (3004) in the API process. The public port answers 404 for `/api/v1/operator`, and the console's port for everything else. A check of the host name would depend on a header the caller writes.
2. **Off by default.** Without `OPERATOR_DB_PASSWORD` the role `folio_operator` cannot sign in to the database and the port is not opened.
3. **`folio_app` may only add log entries**, so that a change made in another module is recorded in the same transaction. The worker uses the console's role for its emails.
4. **The code's key is sealed** with the vault's keys, under a fixed scope of the platform instead of a workspace. The code (RFC 6238) is about 60 lines of our own, checked against the RFC's test values; no dependency.
5. **Server commands** make the first Super Admin and recover one. They print a link that works once; nothing is emailed.
6. **Lock after 8 failures** in a row (`[OPEN]`, no number was accepted). Sessions already open stay, so that a stranger's failures cannot throw an operator out.

**Alternatives.** A separate API process: stronger separation, but about 490 MB more memory and a second deployment. Can follow later, since the port is already separate.

**Consequences.** One new setting on the API and the worker, one role to create once on an existing database. A fault that stops the API stops the console too.

**Status.** Accepted, except the number in item 6.

## D207 · The platform admin's web app · 2026-12-24

**Context.** M34-C02. The prototype fixes look and behavior; how the app is built and what it can already show is open.

**Decision** (agent; phase 1 ordered by the owner).
1. **`apps/admin`**, a Next.js app of its own on port 3003. It passes only `/api/v1/operator/` on to the console's port. It takes nothing from `apps/web`; the architecture check enforces that.
2. **Own components with the prototype's stylesheet**, since the look differs from the CRM. Dialogs, menus and tooltips use the library the CRM uses.
3. **Only what exists is shown.** Sidebar, search and shortcuts list built pages. Searching records comes with the first records (C04), system status with C06, the notification bell with C07.
4. **Audit list and export come now** instead of in C03, so that the table is proven on a real screen.
5. **Numbered pages instead of cursors**, as in the prototype. Paging and export stop at 10,000 rows and say so. No released client used the old form.
6. **The log knows a closed list of actions**, so its filter offers each and a mistyped one does not compile.
7. **Text indexes on the log** (`pg_trgm`, part of PostgreSQL). D94's reason against them, row-level security, does not apply to this table.
8. **New dependency `qrcode.react`**: draws the code that an authenticator app scans, in the browser, so that the key reaches no other service.

**Alternatives.** Sharing the CRM's components: two looks in one library. Cursor pages: no page numbers and no total.

**Consequences.** A third web app to build. No server runs it yet: address, container and Caddy entry come with hosting (D08).

**Status.** Accepted.

## D208 · Administrators and roles of the platform admin · 2026-12-25

**Context.** M34-C03. BR-OPS-007, 011 and 012 say what holds; how the server keeps it, and a few cases they leave open, were to be settled.

**Decision** (agent; phase 1 ordered by the owner).
1. **Allowed domains are a server setting**, `OPERATOR_EMAIL_DOMAINS`, matched exactly. Without it: any address in development, none in production. The server command for the first Super Admin is not bound by it.
2. **One change at a time.** Every change of an administrator or role waits for the one before and then reads the caller again. So two Super Admins cannot suspend each other, and someone just suspended changes nothing more.
3. **Another Super Admin must be able to sign in**: a locked one does not count. Stricter than the text.
4. **Only a Super Admin unlocks** (BR-OPS-002), although §G named only `admins.manage`; both are needed.
5. **Giving a permission one lacks** is refused on invitation, change of role, new role and when added to a role. What a role already holds may stay. Restoring someone is not giving.
6. **A reason** is asked for change of role, suspend, restore, unlock and reset of the code. The prototype did not ask for it on a change of role; BR-OPS-008 does.
7. **Reset of the code emails the person** (threat TM-210). Sending an invitation again ends the old link at once.
8. **Someone suspended before accepting** goes back to invited and needs a new link.
9. **Refused changes** are logged as denied, not as failed.
10. **Added to §G's list**: export of administrators, counts for the page's figures, error `ROLE_BUILT_IN`. Sessions have no export and no location, which is not collected.

**Alternatives.** Locking only the two accounts involved: more cases to get right for something that happens rarely. Domains on the settings page: that page comes with C18.

**Consequences.** No migration. Production needs the new setting before anyone can be invited. Items 3, 4 and 6 are for the owner to confirm.

**Status.** Accepted.

## D209 · System health, background jobs and webhook logs of the platform admin · 2026-12-25

**Context.** M34-C06. BR-OPS-035 to 038 say what holds. How health is measured, where the thresholds lie and what "cancel" means for each kind of job was open.

**Decision** (agent; phase 1 ordered by the owner).

| # | Topic | Decision |
|---|---|---|
| 1 | Measuring | API and workers check every 5 minutes. The first to store a round wins, so one is missing only when all are down. Rounds are kept in memory while the database is away |
| 2 | Thresholds (proposed) | Slow: an answer over 2 seconds. Workers: a job more than 5 minutes late. Webhooks, over the last hour: more than 10 % failed, or one waiting 15 minutes, is degraded; half failed, and at least 5, is down. After 11 minutes without a check: unknown |
| 3 | Availability | Share of checks that were not down. A slow answer counts as available. The page's figure is the API's |
| 4 | Incidents | Opened and closed by the measurements, after two checks in a row. Nobody writes them by hand |
| 5 | What is not measured | Shown as unknown. The email provider is checked by the workers only, the web app only at a public HTTPS address |
| 6 | Retention (proposed) | Checks 91 days, request counts 35 days, incidents without limit |
| 7 | Jobs | Read live from Redis: the newest 1,000 per queue and state, and the page says when there are more. Cancelled ones come from the operator log |
| 8 | Cancel | The owning module ends its own record in the same step, so that recovery does not start the job again. Jobs without such an end cannot be cancelled: record merge, mailbox sync, file scan, quote PDF, attachments, revoking access, scoring, erasure and schedules |
| 9 | Contents | Names of fields and sizes only. Values appear for a few of our own fields, never for what a provider sent |
| 10 | Webhooks | Incoming only: Folio sends none. HTTP code and headers are not stored, so they are not shown. Stripe's come with C10 |
| 11 | Replay | A new row with the sender's ID and the first one's expiry date. One waiting at a time |
| 12 | Database role | `folio_operator` also writes the health tables, and reads names of workspaces and deliveries without body or sender's ID |
| 13 | First page | System Health is the first page after sign-in for roles that may see it, until the Overview (C07). The status link in the header comes with C07 |

**Alternatives.** An outside monitoring service: a cost and a second place to look; it is still needed to notice that the whole server is gone. A copy of all jobs in the database: a write for every job, for a page few people open.

**Consequences.** Migration 0086 only adds, apart from one unique index that is rebuilt. If the whole server is down, nothing is measured: the page shows a gap, not "down". Items 2, 6 and 8 are for the owner to confirm.

**Status.** Accepted, except the numbers in items 2 and 6.

## D210 · Businesses, daily statistics and suspension · 2026-12-25

**Context.** M34-C04. BR-OPS-013 to 016 say what holds. What exactly stays open during a suspension, what becomes of work that was due meanwhile, and how the console reads members and subscriptions was open. The owner approved the customer-side drawings on 2026-12-25.

**Decision** (agent; phase 1 ordered by the owner).

| # | Topic | Decision |
|---|---|---|
| 1 | State | Four columns of the workspace, set together. Separate from erasure and from the subscription |
| 2 | Who changes it | Tenancy's own command, with the operator log entry in the same transaction. The typed name and the version are checked there. The page does not offer it for a business awaiting erasure, which nobody can open anyway |
| 3 | What the customer sees | An entry "suspended" or "reactivated" in their own audit log, without category, note or administrator |
| 4 | What stays open | For the Owner: billing, exports, erasure and what those pages need ([Tenancy §G](modules/tenancy/specification.md#g-api-design)). Every new operation is closed unless it says otherwise |
| 5 | API keys and public forms | A valid key gets 403 `WORKSPACE_SUSPENDED`, a wrong one 401 as always. Forms answer 404, like unknown ones |
| 6 | Reminders | One due before the reactivation is cancelled with the reason |
| 7 | Emails to customers | One queued before the reactivation is marked as failed; its author can send it again |
| 8 | Automation | Waiting runs go on. A daily rule lets the missed days pass |
| 9 | What continues | Mail about sign-in, billing and erasure; exports; a merge already running; scoring; expiry of quotes; in-app notifications |
| 10 | Contact | An optional address, `SUPPORT_EMAIL`, until support requests exist (C16) |
| 11 | Reading | Four views that run with the console role's rights, on named columns only |
| 12 | Statistics (proposed) | Counted once a day in UTC, kept 400 days. "Last activity" is the last entry a member caused in their audit log, as of that count |
| 13 | Export by the Owner | The page offers every list as a file, archived records included, up to 50 columns each |
| 14 | First page | Businesses comes first after sign-in until the Overview (C07) |

**Alternatives.** Ending the members' sessions: they may work in other workspaces (BR-OPS-014). Holding late emails back and sending them on reactivation: BR-OPS-015 forbids it.

**Consequences.** Migration 0087 adds columns, a table and views, and widens one check. The two suspension events come with C07, their first consumer. Left out against the prototype, because Folio does not have them yet: MRR, invoices, add-ons, coupons, modules, support access, links to user pages.

**Status.** Accepted, except item 12. Items 5, 7, 8 and 9 are for the owner to confirm.

## D211 · Users: locking, disabling and security events · 2026-12-25

**Context.** M34-C05. BR-OPS-017 and 018 say what holds. The number of failures, what locking does to open sessions, and how quickly a live stream notices the end of a session were open.

**Decision** (agent; phase 1 ordered by the owner).

| # | Topic | Decision |
|---|---|---|
| 1 | Lock (proposed) | After 8 wrong passwords in a row, as for administrators. A successful sign-in starts the count again. It does not end by itself |
| 2 | Open sessions of a locked user | They stay: a stranger's guesses must not sign anyone out |
| 3 | Answers | Locked, disabled and not verified get the 401 of a wrong password. A reset of a disabled account is accepted and no email is sent; an old link reads as invalid |
| 4 | Reset by email | Unlocks. It does not enable |
| 5 | Order of states | Disabled, locked, pending, active: the first that applies is shown |
| 6 | Who changes it | Identity's own commands, with the operator log entry in the same transaction. They lock the user, as sign-in and renewal do, so that no session slips past |
| 7 | Conflicts | Judged by the user's state, not a version: a second "disable" gets 409 |
| 8 | Reasons | For disabling, enabling, unlocking and ending all sessions. Ending one session and sending the verification link again need none |
| 9 | A session on screen | The whole chain of renewals. "Last seen" and "last active" are the last renewal, at most 15 minutes behind, which saves a write on every request. No column `last_seen_at` |
| 10 | Live streams | Check the session every 50 seconds instead of every 5 minutes |
| 11 | Security events | 14 kinds with address and device. An operator's own address is only in the operator log |
| 12 | Verification link | At most 5 an hour per user, like password resets |

**Alternatives.** An automatic unlock after some time: the rule names two ways out only. A lock per address: rate limits do that already.

**Consequences.** Migration 0088 adds columns, a table, two indexes and three views, and fills `last_active_at` from the sessions still kept. Two-step sign-in is left out until users have it (M23). Security events are kept without an end until W10 is decided.

**Status.** Accepted, except item 1. Items 1 and 2 are for the owner to confirm.

## D212 · Overview, notices to administrators and search · 2026-12-25

**Context.** M34-C07. BR-OPS-028 and 044 say what counts and what is told. How to compare with the past, when a notice exists and what an unattended page may do were open.

**Decision** (agent; phase 1 ordered by the owner).

| # | Topic | Decision |
|---|---|---|
| 1 | MRR | Active, past-due and canceled-but-still-paid subscriptions: price × seats, a year ÷ 12, per currency. Coupons come with C09 |
| 2 | Its history | Nothing kept it, so the worker notes each day per plan from now on. Earlier months read "Not measured", never 0 |
| 3 | Gained, lost | Registered; erasure completed. The erasure ledger keeps the date of registration |
| 4 | Active | A business: activity in the daily counts. A user: last activity, so a range that ended in the past has no figure |
| 5 | Needs attention | Past due shows monthly revenue at risk until invoices are copied (C11). Trials ending within 3 days |
| 6 | Finding news | The worker looks every minute, up to 3 days back, so nothing is lost while it is down. Suspension and reactivation come by event |
| 7 | One notice each | Per operator, kind and subject. Dead jobs: one per kind of job and day. Who joins later is not told old news |
| 8 | Keeping (proposed) | 90 days |
| 9 | Email | Only incidents and the weekly summary, by the existing preferences. Summary on Mondays from 07:00 UTC (proposed) |
| 10 | Idle sessions | A page refreshes itself; after a minute without touch it says so (`X-Folio-Unattended`), and the server does not renew the idle time |
| 11 | First page | The Overview, for every role; a role sees only its parts |
| 12 | Search | Pages, businesses and users, five each, by permission. Later areas join with their chores |

**Alternatives.** Working out past MRR from today's subscriptions: invented figures. A notice in the transaction of each source: every module would have to know the console. No refresh at all: the bell would be stale.

**Consequences.** Migration 0089 adds two tables, three views, an index and a column. If the workers are down, no email about it can go out; the status in the bar is the sign. The unattended header can only shorten a session, so a client that leaves it out gains nothing it did not have. Not yet: access decisions (C17), unassigned tickets (C16), the setting which notices exist (C18).

**Status.** Accepted, except items 8 and 9 (time), which are for the owner to confirm.

## D213 · Only a Super Admin acts against a Super Admin · 2026-12-25

**Context.** Anyone whose role holds `admins.manage` (Security Admin, or a custom role) could suspend a Super Admin, change their role or reset their code, and so lock the owner out.

**Decision** (owner). These three changes to a Super Admin, also an invited one, need the role Super Admin. The role counts, not its permissions: a custom role with every permission is refused as well. Refusals are logged as denied.

**Alternatives.** Leaving it to `admins.manage`: a smaller role, or a stolen account with it, outranks the owner.

**Consequences.** BR-OPS-011, §G and AC-OPS-021 say so. No migration. With a single Super Admin, only the server command recovers them, so a second one is advisable. Not changed: restoring a Super Admin, ending one of their sessions, and giving the role, which needs every permission it holds (D208 item 5).

**Status.** Accepted.

## D214 · Only a Super Admin gives the role Super Admin · 2026-12-25

**Context.** After D213 a custom role with every permission could still make someone a Super Admin, who could then act against the others.

**Decision** (owner). Inviting someone as Super Admin, or changing someone's role to it, needs the role Super Admin. This adds to D208 item 5 and replaces the last part of D213's consequences.

**Consequences.** BR-OPS-012, §G and AC-OPS-021 say so. No migration. The server commands for the first Super Admin and for recovery are not affected.

**Status.** Accepted.

## D215 · Local, staging and production settings · 2026-12-26

**Context.** The owner asked for three environments with one short guide.

**Choice.** Extend D102 with an explicit environment at setup. Each host generates its own private `.env` and uses a distinct Compose project. Staging uses domain HTTPS and the same private mail catcher as local. Production requires provider SMTP.

**Trade-off.** Keeping one environment per Docker host avoids switching secrets for backups and restores. Running all three together would require different ports and subnets. Existing installations keep their settings and volumes. The Azure rehearsal in D49 remains separate.

**Status.** Accepted by the owner on 2026-12-31.

## D216 · Create the first Super Admin at API startup · 2026-12-26

**Context.** The owner approved automatic first setup in all three environments. This extends D206 item 5. Manual setup and recovery remain server commands.

**Choice.** The API invites one Super Admin when the operator console is enabled and empty. Local development with loopback services and Mailpit defaults to `admin@folio.test`. Servers need an explicit recipient. Use the existing transactional invitation and 72-hour link so the person chooses the password and enrols their authenticator.

**Trade-off.** The worker and mail delivery must be running. This avoids a shared default password or a setup link in process logs. Even a pending or suspended account prevents another automatic invitation. Only an explicit server command can replace the first invitation.

**Status.** Accepted by the owner on 2026-12-31.

## D217 · Plans with versions, and how they are built · 2026-12-26

**Context.** The owner approved phase 1 of the platform admin and started phase 2. M34-C08 moves plans from the plan file to the admin site (O3). Prices are not decided, so today's plans stay samples.

**Decision.**

| # | Topic | Choice |
|---|---|---|
| 1 | Who writes plans | Only the admin site's database role. The CRM's role may read them, so a fault in the CRM cannot change a price |
| 2 | Versions | One table. The database itself refuses a change to a published version, apart from its replacement and its Stripe price IDs |
| 3 | Subscribers | Each keeps its version and price. A new seat count on the same plan keeps the version; choosing another plan takes the version on offer |
| 4 | Month and year | One plan can have both prices. The checkout names the interval |
| 5 | Unlimited | Stored as the largest whole number; only the screens say "Unlimited". Not possible for seats, storage, automation runs an hour and history |
| 6 | Currency | Fixed per plan. A new plan takes the default plan's currency |
| 7 | Publishing | Stripe's prices are created first. If that fails, the version stays a draft; trying again creates no second price. Without Stripe keys it is published without prices, and the worker adds them once the keys are there |
| 8 | Plan file | Only for the first setup. It refuses to run once a plan was published or drafted in the admin site |
| 9 | Moving today's plans | In one release instead of two, because nothing is deployed. The old columns of `billing_plans` stay until the owner agrees to drop them |
| 10 | Modules in a plan | Recorded and shown. They switch nothing off until M34-C12 |
| 11 | "Workspaces below 1" in BR-OPS-020 | Left out: a plan has no workspace limit (§O) |

**Alternatives.** Writing plans with the CRM's database role, as §F first said: every fault in the CRM could then change prices. Copying plan and price into each subscription: two places that can disagree.

**Consequences.** Migration 0090. BR-BIL-001, BR-OPS-020 and §F to §H say so. A trial of 0 days makes a new business read-only until it pays; the editor says this.

**Status.** Accepted by the owner on 2026-12-31.

## D218 · Coupons and add-ons, and how they are sold · 2026-12-26

**Context.** M34-C09. BR-OPS-026 to 028 say what coupons and add-ons are. Who may use a coupon how often, how seats add up and what an open checkout means were open.

**Decision.** Defaults that can be changed later:

| # | Topic | Choice |
|---|---|---|
| 1 | Who writes them | Only the admin site's database role. The CRM reads them and records its own use of a coupon |
| 2 | Add-ons | Part of a plan's version and fixed with it. Sold at checkout, one of each, for the whole subscription |
| 3 | Seats | The paid seats, at most the plan's, plus the seats of add-ons. Unlimited stays unlimited |
| 4 | What counts | What Stripe reports. Add-ons and discount end with the subscription |
| 5 | Uses | One per business and coupon. An open checkout holds a use, so the last one is never given twice. It is given back when Stripe says that nobody paid |
| 6 | Dates | Whole UTC days, both included, both required |
| 7 | MRR | Seats and add-ons less a running discount. A coupon for the first invoice only does not lower MRR |
| 8 | Refused codes | Unknown, disabled and scheduled codes get the same words |
| 9 | Erased business | Its use of a coupon still counts |

**Limitation.** Stripe's portal cannot change a subscription with several products, only cancel it. So a customer with add-ons cannot change plan, seats or add-ons online, and one who already pays cannot add an add-on. The CRM says so. `[OPEN]`: build this into Folio, or let staff do it (M34-C11).

**Alternatives.** Add-ons as separate subscriptions: the portal could change them, but there would be several invoices and renewal dates. Counting a use only after payment: two businesses could both be promised the last one.

**Consequences.** Migration 0091. BR-BIL-005, BR-BIL-014, BR-OPS-026 and 027 say so. "Money saved" waits for the copies of invoices (M34-C10).

**Status.** Accepted by the owner on 2026-12-31.

## D219 · Folio product homepage · 2026-12-28

**Context.** After reviewing the three hero concepts and asking for a combined design, the owner requested the full website. The previous entry card under D99 offered sign-in and registration without explaining Folio.

**Choice.** Use the combined design at `/`. Link to the existing sign-in and registration screens. Keep the account screens, workspace selection and session behavior intact. Illustrate the sales process with original vector artwork independent of the current CRM screens. Leave sample prices and the test video out.

**Alternatives.** Keeping the entry card and adding a separate product URL would give prospective customers two starting points. Reusing the video would require editing it as the application changes.

**Consequences.** Only the public entry layout changes. The owner’s instruction revises D99 for this page alone. The Identity §J and UI/UX §4 descriptions of the entry card should be reconciled at review. R01 and the existing M02 acceptance criteria remain unchanged. This does not authorize deployment.

**Status.** Accepted by the owner on 2026-12-31.

## D220 · Invoices, payments, refunds and retries · 2026-12-28

**Context.** M34-C10. BR-OPS-022, 025 and 028 say what staff may do with money. How Folio's lists stay in step with Stripe, and what an unknown result means exactly, were open.

**Decision.**

| # | Topic | Choice |
|---|---|---|
| 1 | Lists | Copies of Stripe's invoices, charges and refunds. A customer's copy is read whole after news, once a day, and while a result is unknown. An older answer never replaces a newer one |
| 2 | Refund | Written down before Stripe is asked, under a lock on the payment. One unresolved refund per payment |
| 3 | No answer | The state is "Waiting for Stripe". Within 10 minutes the same request can be sent again with the same key; later Folio only looks it up. Without a trace after 10 minutes it counts as failed |
| 4 | Retry | Only an open invoice. While a result is unknown, the same attempt is repeated. An invoice is paid once at most |
| 5 | Smallest refund | 0.50 in the currency's main unit; 1 where there are no cents |
| 6 | Email copy | Folio's own email to every Owner, with a link to the billing page, not to the PDF |
| 7 | Failed payments | Open invoices with at least one failed payment |
| 8 | Log | An entry with the request, and a second one when Stripe refuses or the bank declines |
| 9 | Erased business | The copies go. Sums per day and currency stay without a name, so past revenue stays right. Money saved by coupons and failed attempts leave them out |
| 10 | "Reference" on the prototype | The invoice number. The console never reads Stripe's IDs |

**Alternatives.** Asking Stripe for each page: no sorting or sums across businesses, and no page while Stripe is down. Changing the copies from each event: events arrive twice and out of order.

**Consequences.** Migration 0092. More webhook events, and more rights for a restricted key ([Stripe note](integrations/providers/stripe.md)). `[OPEN]`: a payment that a customer disputes at the bank is still counted as collected.

**Status.** Accepted by the owner on 2026-12-31.

## D221 · Folio public product website · 2026-12-28

**Context.** The owner requested a multi-page site following D219 and supplied two public contact addresses. Billing BR-BIL-001 identifies the initial prices as samples. The plan endpoint requires sign-in. W10 and the pricing decisions remain open.

**Choice.** Share the homepage navigation, footer and artwork style with Features, Solutions, Pricing, About, Contact, Help Center, Privacy and Terms. The contact page prepares a draft for the visitor’s mail app. Sales and pricing use `sales@folio.com`. Support and general enquiries use `info@folio.com`. The visitor decides whether to send. Help search uses local guide text.

**Alternatives.** A server-side contact form would introduce storage or mail handling and abuse controls. Publishing the workspace plan list would require separate public access rules and approved prices.

**Consequences.** R01, M02 acceptance criteria and account screens remain unchanged. The site explains billing and account controls. `[OPEN]` Owner-approved prices, privacy policy and terms of service are needed for publication of those details. No new data collection, external service or deployment.

**Status.** Accepted by the owner on 2026-12-31.

## D222 · Public website motion · 2026-12-28

**Context.** The owner explicitly requested transitions on the D221 site. UI/UX normally excludes page transitions to keep application navigation immediate.

**Choice.** Limit the exception to marketing content. Use the existing motion tokens for page entry, disclosure changes and menus. Keep browser scrolling, keyboard controls and reduced motion. Preserve the header and footer between pages.

**Consequences.** No route delay, scroll interception, animation dependency or change to Identity, the authenticated application or R01. Review the public exception with D221 before reconciling the UI/UX motion guidance.

**Status.** Accepted by the owner on 2026-12-31.

## D223 · Subscriptions, their actions and pause · 2026-12-29

**Context.** M34-C11. BR-OPS-023 and 024 name the actions. What each does at Stripe, which state allows which, and what happens without an answer were open.

**Decision.**

| # | Topic | Choice |
|---|---|---|
| 1 | Paused | New state `PAUSED`: read-only like `LOCKED`, no MRR. Only staff pause and resume |
| 2 | Unused time | Not credited on a pause. Staff can refund the payment. `[OPEN]` |
| 3 | Now or at renewal | Same interval and at least today's total: now. A lower total, or another interval: at renewal. During a trial or pause: now, without a charge |
| 4 | Ended subscription | A new one, paid at once with the saved payment method. Without one: 409, and the Owner buys in the CRM. The old coupon is not carried over |
| 5 | Cancel | At the period's end only for an active one. In a trial, past due or paused: now only |
| 6 | Resume that is not paid | Stays paused. Its invoice is open in Billing; paying it there resumes |
| 7 | Seats and add-ons | Seats stay, up to the new plan's maximum. An add-on stays if the new version has one with the same limit and amount; others are named as lost |
| 8 | No answer from Stripe | The request waits, others get 409 `SUBSCRIPTION_BUSY`. The worker reads Stripe every 15 seconds. No trace after 2 minutes: failed |
| 9 | Status in the console | Unpaid reads "Past due" also after the business became read-only |
| 10 | Reason | Needed for change, trial, pause, resume and cancel; not for keep and for removing a planned change |
| 11 | Overview | "Past due" shows the unpaid sum of open invoices instead of monthly revenue at risk |

**Alternatives.** Stripe's `pause_collection`: periods go on and invoices are written, so it is not a pause. Keeping planned changes in Folio and applying them on the day: a missed job would charge the old price.

**Consequences.** Migration 0093. A restricted key needs to write subscriptions. API answers have the new value `PAUSED`; the only clients are Folio's own two sites. Answers the staff part of D218: staff change the plan of customers with add-ons.

**Status.** Accepted by the owner on 2026-12-31.

## D224 · Modules, feature flags and the one access decision · 2026-12-29

**Context.** M34-C12. BR-OPS-029 to 031 give the order of the four steps. How the CRM enforces them, what it answers and what happens to background work were open. Until now a plan's modules were only shown.

**Decision.**

| # | Topic | Choice |
|---|---|---|
| 1 | Where | `FeatureAccess` in Platform. The workspace pipeline asks it on every request; nothing is cached, so a change counts at once |
| 2 | Which module | Each permission belongs to one module or to the core. Routes without such a permission name theirs. A test lists every route that is open to all |
| 3 | Answer | Planned, or its flag is off: 404. Not in the plan: 402 `MODULE_NOT_INCLUDED`. Then the role: 403 |
| 4 | Background work | Mail sync and sending, imports, automation and reminders wait. Web forms, lead webhooks and shared quotes of a closed module answer 404. Exports that are running finish |
| 5 | Always readable | Custom fields, option sets and tags, because records need them. Lead scores go on; only their settings close |
| 6 | Data | Kept and hidden. A list of a closed module cannot be exported. `[OPEN]`: whether an Owner gets an export before a downgrade |
| 7 | Modules in the database | Only those whose availability was changed; names, order and requirements are in code. What is not built cannot leave "planned" |
| 8 | History | Read from the operator log. No table `feature_flag_changes`: the same facts would stand twice |
| 9 | Place in the rollout | From a hash of flag key and workspace, 0 to 99. The same for good, and different for each flag |
| 10 | Numbers in the dialogs | Counted with the condition that also decides in the CRM. They leave out suspended businesses |
| 11 | Environment | `FLAG_ENVIRONMENT`, production by default. The staging stack is set to staging |
| 12 | Rules per flag | Up to 200 businesses, a technical limit |
| 13 | In the CRM | Navigation, tabs and panels of a missing module are not shown. Its address says that it is not part of the plan and links Owners and Admins to Billing |

**Alternatives.** A flag service: a new dependency and a second place that decides. Checking only in the pages: the API would stay open.

**Consequences.** Migration 0094. **Plans now switch modules on and off.** Plans from the plan file have every built module, so nobody loses anything by the update. Reads can answer 402. No feature of this release is behind a flag; the first one that needs it adds its key.

**Status.** Accepted by the owner on 2026-12-31. The open part of item 6 is decided in D236.

## D225 · Integration providers in the platform admin · 2026-12-29

**Context.** M34-C13. BR-OPS-032 and answer O5 let staff enter provider secrets in the console. Which secrets, how they meet the server's settings, and what "disabled" does to running work were open.

**Decision.**

| # | Topic | Choice |
|---|---|---|
| 1 | Where | `ProviderSettings` in Platform, table `platform_providers`. Read at every use, so a change counts at once in every process |
| 2 | Order | A stored secret wins over the server's settings, always with the client ID stored beside it. Without one the server's settings count |
| 3 | What can be replaced | Gmail and Microsoft 365: client ID and secret. Stripe: only the API key. Signing secrets stay on the server and are shown masked |
| 4 | Email | Status only. This server deliberately has no mail login; the workers do. Editing comes with the email settings (M34-C18) |
| 5 | Test first | The provider is asked with the new values, outside a transaction. Only accepted values are saved; otherwise 409 `PROVIDER_TEST_FAILED` and nothing changes |
| 6 | Harmless request | Google and Microsoft: a token request with a grant that does not exist; `invalid_grant` means that the credentials were accepted. Stripe: one of Folio's own prices is read, so a key of another account or mode is refused |
| 7 | Last four characters | Only of a secret with at least 12; a shorter one shows none |
| 8 | Switch | Gmail and Microsoft 365. Stripe has `BILLING_ENABLED`; email has no switch, since sign-in depends on it |
| 9 | While off | Not offered; sign-in, sync and sending stop with `PROVIDER_DISABLED`; its webhooks answer 404. Disconnecting still tells the provider. Connections keep their state, and the next poll goes on from the saved position |
| 10 | Unsent emails | Fail with a reason; people send them again. Nothing is sent by itself days later |
| 11 | Logs | From the operator log and each connection's latest failure. No table of their own |

**Alternatives.** A list of enabled providers in the server's settings: every change is a deployment. Saving first and testing after: a typing error would stop every mailbox.

**Consequences.** Migration 0095. A secret replaced in the console makes the server's variable without effect. Another client ID ends the access people gave, so their mailboxes must sign in again; the dialog says so. The tests use fakes of the three providers, not real accounts.

**Status.** Accepted by the owner on 2026-12-31.

## D226 · System emails in the platform admin · 2026-12-29

**Context.** M34-C14. BR-OPS-033 lets staff edit the emails Folio sends to customers. Which emails, how a text is checked, and how a test is sent were open.

**Decision.**

| # | Topic | Choice |
|---|---|---|
| 1 | Where | `SystemEmails` in Platform. Each email is defined by the module that sends it, with its variables and standard text; a wrong text in code stops the start |
| 2 | Which emails | The ten that customers get: verify address, password reset, invitation, erasure requested, workspace erased, trial ending, payment failed, read-only soon, invoice copy, task reminder |
| 3 | Not editable | Emails to Folio's own staff: a mistake there could lock staff out. Emails Folio does not send yet appear when they are built |
| 4 | Text | Plain text. A paragraph after an empty line. A link only as `[text]` followed by `({{action.url}})`, in a paragraph of its own. At most 5,000 characters, a technical limit |
| 5 | Values | Put in once, escaped, on one line. A name that contains `{{…}}` stays text |
| 6 | Drafts | One per email. It may be saved with mistakes; they stop publishing and testing with 409 `EMAIL_NOT_READY` |
| 7 | Versions | Numbered, never changed or deleted; the highest is in use. The standard text is number 0 and can be restored as a draft. The page lists the newest 50 |
| 8 | Test | Sent by the worker through the outbox, since the API has no mail login. Only to the operator's own address, with `[Test]` in the subject and sample values. The draft if there is one |
| 9 | A version that cannot be used | The standard text is sent, the log says `SYSTEM_EMAIL_UNUSABLE`, and the page shows "Not usable" with the reason |

**Alternatives.** HTML templates: script and false links become possible. Texts only in the database: a wrong row would stop sign-up and password reset.

**Consequences.** Migration 0096. The wording customers get is unchanged until staff publish something. A later release that removes a variable makes published texts with it unusable; customers then get the standard text.

**Status.** Accepted by the owner on 2026-12-31.

## D227 · Announcements in the platform admin and the CRM · 2026-12-29

**Context.** M34-C15. BR-OPS-034 sets the texts, priorities, audiences and states. How a message starts and ends, who closes what, and how the CRM is kept to its own messages were open.

**Decision.**

| # | Topic | Choice |
|---|---|---|
| 1 | Start and end | Follow from the clock when someone looks. No job switches anything, so none can be late. Stored states are draft, published and archived |
| 2 | Who sees it | The database decides, with a row policy: published, within its times, and for all, this workspace or its plan. The CRM's database role cannot read the audience, drafts or who wrote it |
| 3 | Plan audience | Whoever has the plan at the moment of looking. Every plan that was ever published can be chosen |
| 4 | Closing | Only info. Per member and workspace, for good. Not while the workspace is read-only, which refuses every write (BR-BIL-004); the button is then not shown. Someone in two workspaces closes it in each. Removed when the workspace is erased |
| 5 | Critical | "Stays until archived" is taken literally: it cannot have an end |
| 6 | Text | Plain text; the message is one paragraph, and line breaks become spaces |
| 7 | Chosen businesses | 1 to 200, a technical limit |
| 8 | Publishing | Now, which sets the start to now, or at its start, which must be ahead. Refused when the end has passed or a chosen business is gone |
| 9 | Reach | Active businesses, counted at that moment |
| 10 | In the CRM | One at a time, most important first, then the latest. Read again every 5 minutes. A failure to read shows nothing |

**Alternatives.** A job that switches states: late when the queue is behind. A filter in the CRM's code only: one mistake would show a customer another customer's message. Closing per person across workspaces: needs data outside a tenant.

**Consequences.** Migration 0097. An open tab shows or drops a message up to 5 minutes late; a page load is immediate.

**Status.** Accepted by the owner on 2026-12-31.

## D228 · Support tickets in the platform admin and "Contact support" in the CRM · 2026-12-29

**Context.** M34-C16. BR-OPS-039 sets the fields, the statuses and what a reply does. Who reads what, the numbers, the limits, and how support works for a read-only or suspended workspace were open.

**Decision.**

| # | Topic | Choice |
|---|---|---|
| 1 | Number | `FS-1001` and up, one count over all businesses, the same for customer and staff |
| 2 | Categories | A problem, how to, billing, account, other |
| 3 | What the customer sees | Three states: With Folio (open, on hold), Answered (pending), Solved (solved, closed). The operator's first name only. Never priority, assignee or notes |
| 4 | Who sees it | Members their own; Owners and Admins all of their workspace. Decided by the service and by a row policy; the CRM's role cannot read the hidden columns |
| 5 | Read-only workspace | Members can still write to support. This adds an exception to BR-BIL-004: whoever cannot pay must be able to ask |
| 6 | Suspended workspace | Only Owners can, as BR-OPS-014 says |
| 7 | Limits | Subject 120. Per person 10 new requests and 60 answers an hour (proposed); refused when the counter is down |
| 8 | Customer's answer | Reopens from every status, closed included. "It's solved" sets solved |
| 9 | Staff's reply | Emails the requester with the text, unless they left the workspace. Refused while the business is being erased |
| 10 | Status, priority, assignee | Saved together with a button, guarded by the version. The drawing saved each choice at once; with the keyboard, each step through a list would have been stored and logged |
| 11 | Assignee | An active operator with `support.manage` |
| 12 | Nobody has it | Shown in the overview and as a notice to operators with `support.view` |
| 13 | Log | That someone replied, noted or changed, and the number of characters; never the text |

**Alternatives.** An outside help desk: another provider with customer data, and a cost. A number per business: staff could mix up two tickets. Closing solved tickets after some days: a business rule nobody stated.

**Consequences.** Migration 0098. Event `operator-console.ticket-replied.v1`, IDs only. The email holds the answer's text, so support answers also lie in the requester's mailbox. No attachments and no answering by email.

**Status.** Accepted by the owner on 2026-12-31.

## D229 · Launch before more features, and the open questions of phase 2 · 2026-12-29

**Context.** The owner asked for advice on phase 2 (M34-C08 to C11) and accepted it. Every payment test so far uses a stand-in for Stripe.

**Decision.**

| # | Topic | Choice |
|---|---|---|
| 1 | Approval of phase 2 | After the money flows have passed against a real Stripe test account |
| 2 | New features | Paused, M34-C17 included. First: the Stripe check, prices, legal texts, hosting, email provider; then the parts of phase 5 that a launch needs, the security review (C20) and a few pilot customers |
| 3 | Pause (D223, row 2) | No automatic credit for unused time. Staff refund by hand in fair cases |
| 4 | Disputed payments (D220) | Not revenue until the dispute is won. To be built after the Stripe check |
| 5 | Plan or seats online with add-ons (D218) | Staff do it. Built when customers ask |
| 6 | Unused columns of `billing_plans` (D217) | Kept until the Stripe check passes; then dropped, after asking the owner once more |
| 7 | Prices | Still the owner's to set. Advice: two or three simple plans, after asking a few target customers |
| 8 | Pushing | Not now |

**Consequences.** A new command, `pnpm billing:stripe-check`, outside the test suite because it needs an account and the network. No new dependency. The work since the last push is only on the owner's computer.

**Status.** Accepted by the owner.

## D230 · Hostinger staging rehearsal · 2026-12-29

The owner chose the existing Hostinger VPS, `crm.jocode.live`, and staging with test email. This rehearsal uses the portable release stack (D102, D215). The Azure procedure (D48, D49) remains unused. Production hosting, SMTP and customer launch decisions stay open.

The server runs its clean clone at `fa6cb78`. This avoids pushing local changes (D229) and leaves the newer reliability fixes for a later release. The two images were built sequentially on the single CPU. Mailpit accepts local access through an SSH tunnel. The web application is public and is for test data only.

**Status.** Accepted by the owner on 2026-12-31.

## D231 · Platform admin in the release stack · 2026-12-31

**Context.** The owner looked for the admin sign-in on staging. D207 left its address, container and Caddy entry to hosting; the owner has now ordered them.

**Choice.**

| # | Topic | Choice |
|---|---|---|
| 1 | Switching on | An extra Compose file, `compose.admin.yaml`. A server without it runs exactly as before |
| 2 | Address | A host name of its own, `ADMIN_DOMAIN`, never a path of the CRM |
| 3 | Who reaches it | Only `ADMIN_ALLOWED_IPS`, judged by the connection's own address; others get 403. Compose refuses to start without the list, because 8 wrong passwords lock an account and the console's own list comes with M34-C18 |
| 4 | Client address | The admin site has a fixed address among the trusted proxies, so sign-in limits and the log see each administrator |

**Trade-off.** An administrator whose address changes is shut out until `.env` is updated over SSH. Other containers of the stack can open the console's port; it still asks for sign-in.

**Status.** Accepted by the owner on 2026-12-31.

## D232 · Pause and resume as Stripe really does them · 2026-12-31

**Context.** The first run against a real Stripe test account (D229). Pause and resume were refused: Folio sent two settings in a wrong shape, and the stand-in accepted them. Resume also charges differently from BR-OPS-024, which says that the new period is charged today.

**Decision.**

| # | Topic | Choice |
|---|---|---|
| 1 | Resume after the paid period | As before: the new period is paid now, or the subscription stays paused |
| 2 | Resume within the paid period | Stripe's own way: a new period starts today, nothing is collected now, and the added days are on the next invoice |
| 3 | What is planned next | Follows the phase that Stripe names as running, not the server's clock |

**Alternatives.** For row 2, `billing_cycle_anchor[type]=unchanged` keeps the old renewal date, so the customer loses the paused days. Charging the full new period today would charge the rest of the paid period twice.

**Consequences.** The resume dialog and the API description say both cases. When the owner accepts row 2, BR-OPS-024 gets the same wording. No migration.

**Status.** Accepted by the owner on 2026-12-31.

## D233 · Disputed payments · 2026-12-31

**Context.** D229, row 4: a disputed payment is not revenue until the dispute is won. How Folio learns of a dispute, on which day it counts and what it blocks were open. Checked with a real Stripe test account.

| # | Topic | Choice |
|---|---|---|
| 1 | States | `INQUIRY` (a question, no money taken), `OPEN`, `WON`, `LOST`, `CLOSED` (ended without taking money). A status that Folio does not know counts as `OPEN` |
| 2 | Revenue | `OPEN` and `LOST` are taken off, on the day the dispute began (UTC), like a refund on its own day. `WON` takes nothing off, so that month's figure goes up again |
| 3 | Payment | Shown as "Disputed" or "Dispute lost", before any refund status. Several disputes of one payment each count for their own amount |
| 4 | Refund | Refused with 409 `PAYMENT_DISPUTED` while open or lost, as Stripe does. Allowed during an inquiry and after a win |
| 5 | How it arrives | Stripe's report names the payment and no customer, so the workspace is found through the copied payment. A report that comes before its payment is dropped; the next reading of the invoices finds the dispute |
| 6 | Answering | In Stripe's dashboard. The invoice page shows until when |
| 7 | Erased business | Its sum stays, without a name. A dispute that is won after the erasure stays taken off |

**Not built.** A notice to staff when a dispute begins, answering from Folio, Stripe's dispute fee, and any effect on the subscription: it stays active.

**Consequences.** Migration 0099. The webhook endpoint needs five more events and a restricted key needs to read disputes ([Stripe note](integrations/providers/stripe.md)). API answers have new payment statuses; the only client is Folio's own admin site. Closes the open item of D220.

**Status.** Accepted by the owner on 2026-12-31.

## D234 · Notice to staff about a dispute · 2026-12-31

**Context.** The owner accepted D233 and ordered the notice it left out. A dispute that nobody answers in time is lost.

| # | Topic | Choice |
|---|---|---|
| 1 | When | While Stripe waits for an answer and the date has not passed, however old the dispute is. Not for one that is answered or over |
| 2 | How often | Once per dispute. A question of the bank that becomes a dispute is told again |
| 3 | Who | Staff who may see billing |
| 4 | Email | Yes, on until somebody switches it off under Account settings ("Disputed payments"). Not sent if the dispute was answered meanwhile |
| 5 | Content | Amount, date and a link to the invoice. No name of a business in the email |

**Not built.** A reminder shortly before the date.

**Consequences.** Migration 0100. Saving the email choices needs the new field `disputes`; the only client is Folio's own admin site.

**Status.** Accepted by the owner on 2026-12-31.

## D235 · Reminder before the last day of a dispute · 2026-12-31

**Context.** The owner accepted D234 and ordered a reminder 2 days before the last day for an answer.

| # | Topic | Choice |
|---|---|---|
| 1 | When | Once, from 48 hours before the last moment, while Stripe still waits for an answer |
| 2 | Not when | It was answered, or the first notice itself came within those 48 hours |
| 3 | Who and how | As the first notice (D234): staff who may see billing, in the bell and by email. The same switch turns both emails off |

**Consequences.** Migration 0101: one more kind of notice.

**Status.** Accepted by the owner on 2026-12-31.

## D236 · Export before a plan without some modules · 2026-12-31

**Context.** D224 left open whether a business can export a module's data before a plan without it begins. The owner ordered the export offer.

| # | Topic | Choice |
|---|---|---|
| 1 | Where | Settings → Billing names the modules that go and the day, with a button for each list that can be exported. "Choose a plan" shows the same before paying |
| 2 | Who | Owners and Admins, as they may export. Only Owners get the email |
| 3 | Email | One per planned plan, as soon as it is planned; not for another date or interval. Not sent if the change was removed or made meanwhile. Staff can edit its text ("Smaller plan ahead") |
| 4 | Banner | On every page in the last 7 days, as before the end of a trial (proposed) |
| 5 | What can be exported | Contacts, companies, leads and deals, the exports that exist. For other modules the page and the email say that there is none |
| 6 | Changes that apply at once | No time before them: staff during a trial or a pause, and a change in Stripe's portal that the portal does not schedule. The staff dialog says to let an Owner export first |
| 7 | After the change | As D224: kept, hidden, no export until a plan includes the module again. The export now answers 402 `MODULE_NOT_INCLUDED` as BR-OPS-029 says; it answered 403 |

**Alternatives.** Export after the change for some days: a new rule and number, and a second way past the one access decision. Files made by Folio for everyone: personal data stored that nobody asked for.

**Consequences.** No migration. `getBilling` has `plannedChange`, and plans list their modules. Every planned change now shows on the billing page, also one that loses nothing.

**Status.** Accepted by the owner on 2026-12-31.

## D237 · Staging sends real email and runs the platform admin · 2026-12-31

**Context.** D230 put staging on Hostinger with Mailpit. The project is now a portfolio showcase: visitors must be able to sign up. The owner supplied a Gmail account, Stripe test keys and the platform admin's address, and ordered the update.

| # | Topic | Choice |
|---|---|---|
| 1 | Email | Gmail over SMTP instead of Mailpit. A staging choice; D11 stays open for production |
| 2 | Demo company | Loaded while Mailpit still caught mail, so that its three invented teammates could join |
| 3 | Platform admin | On its own address, open only to the owner's network range |
| 4 | Payments | Off, although the test keys are set: a workspace whose trial ends unpaid becomes read-only, the demo too |
| 5 | Demo sign-in | Not published: all four accounts share one password, which includes the Owner's |

**Consequences.** Mail to the demo's invented addresses bounces to the Gmail account. The owner's provider changes the address; outside the range the admin site answers 403 until `ADMIN_ALLOWED_IPS` is updated.

**Status.** Ordered by the owner on 2026-12-31. Items 4 and 5 are proposed.

## D238 · "Try the demo" with a read-only account · 2026-12-31

**Context.** Folio is a portfolio showcase. A visitor should see it filled with data without registering. D237 item 5 kept the demo sign-in private, because its password also opens the Owner's account.

| # | Topic | Choice |
|---|---|---|
| 1 | Entry | One button on the home and sign-in pages; no password exists to publish |
| 2 | Rights | A custom role with read permissions only, and the server refuses every change of this account on every route |
| 3 | Session | At most 1 day; request limits per address |
| 4 | Switch | `DEMO_VISITOR_EMAIL`; empty, the default, means no demo |
| 5 | Not chosen | A demo that visitors can edit, reset every day: more to build, and visitors would see each other's text |

**Consequences.** Visitors share one account, so they also share its personal settings, which nobody can change. Settings only an Owner or Admin sees stay out of the demo.

**Status.** Items 1 and 2 ordered by the owner on 2026-12-31 ("try demo button with limited account"). Items 3 to 5 are proposed.

## D239 · Demo dates spread over the past weeks · 2026-12-31

**Context.** The demo is loaded through the API in one go, so every deal was created today and the dashboard showed a sales cycle of 0 days.

**Decision.**

1. A command (`demo-dates.ts`) runs after the loading. It dates each deal one day before its first activity, closes the won and lost ones at 45 to 90 % of the time since, and dates leads, companies and contacts to match.
2. It changes only the one workspace that `DEMO_EMAIL` owns, with the application's own database role.
3. Run every day by the server's own scheduler, it moves all dates forward by the days that have passed. The deal won last is always won today, because the dashboard opens on the current month. A second run on the same day changes nothing.
4. Deal history stays as written. It is append-only for every role (BR-SAL-025), and the demo is no reason to switch that off. On a deal's page its entries keep the day of loading.

5. Since 2027-01-01 the demo also has meetings and tickets, and its visitor may read both. A meeting two weeks past comes back four weeks later on the same weekday. A ticket with a recorded warning or missed target is not moved: the database keeps that record for everyone.

**Rejected.** A date field in the API for creation times: a feature nobody asked for, open to misuse.

**Consequences.** Deal history does not move, so after about six weeks its entries are older than the deals they belong to. Loading the demo into a fresh workspace corrects that.

**Status.** The spreading was ordered by the owner on 2026-12-31. Items 1 to 4 were decided under the owner's instruction of the same day to take product ownership.

## D240 · Two-step sign-in and its workspace policy · 2027-01-01

**Decision.**

1. With two-step sign-in on, `POST /auth/login` answers 202 with a 5-minute challenge and no cookie. A code from the app or a recovery code starts the session.
2. A wrong code counts as a failed sign-in, so eight wrong passwords and codes together lock the account.
3. The app's key is sealed by the vault in four columns, as in the operator console. Recovery codes are stored as Argon2id digests.
4. Only an Owner can require two-step sign-in in a workspace. A member without it is refused every request there and is led to the set-up. API keys, integrations and automations go on.
5. The policy is refused while the demo account is a member, because that account has no password and can't set it up.

**[OPEN]**

- Turning it on asks for no password, so a stolen open session could lock the owner out.
- Someone who loses both the phone and the recovery codes can't get back in (BR-IDN-010).
- Members get no email or notice when the policy starts.

**Status.** Proposed defaults, chosen under the owner's instruction of 2026-12-31 to take product ownership. Each can be changed.

## D241 · Support access approved by the Owner · 2027-01-01

**Decision.**

1. An administrator asks for named parts, for 1, 4 or 24 hours, with a reason. Only an Owner can approve, and can end it at any time, also while the business is suspended or read only.
2. The end is worked out from the clock on every request, without a job. Opening a part is stored before its data is read, so the Owner never misses one.
3. The console's database role has no right to the decision columns, so a fault in the console can't open a business.

**[OPEN]** How long requests and views are kept (W10). The billing part shows the Owner, because no billing contact is stored.

**Status.** Proposed defaults, chosen under the owner's instruction of 2026-12-31 to take product ownership. Each can be changed.

## D242 · Calendar and linked calendars · 2027-01-01

**Decision.**

1. An invitation goes only to the address of the linked lead, contact or deal, never to a typed one. At most 50 an hour for each member and workspace; without the limiter none is sent.
2. Who sees a meeting but not its record gets the meeting without the name and the customer.
3. Google and Outlook calendars are linked with their own settings, apart from the mailboxes, and stay off without them. Folio stores only busy times from them, and its own meetings win over changes made outside.
4. No attendees are sent to either provider, because Microsoft would email them.

**[OPEN]** Microsoft's permission covers the whole calendar; no narrower one was found. Whether colleagues see outside busy times (built: no). Whether disconnecting removes events already written (built: they stay).

**Status.** Proposed defaults, chosen under the owner's instruction of 2026-12-31 to take product ownership. Each can be changed.

## D243 · Team report · 2027-01-01

**Decision.**

1. A new append-only table `lead_assignments` records who got a lead and when; the migration fills it from the existing leads and audit entries.
2. Conversion rate is the share of leads assigned in the period that are converted by now. Activities count on the day they happened. First response is elapsed time, not working hours.
3. The report opens with `leads.read` or `deals.read`. Figures the reader may not see are empty, not zero.

**Status.** Proposed defaults, chosen under the owner's instruction of 2026-12-31 to take product ownership. Each can be changed.

## D244 · Outbound webhooks · 2027-01-01

**Decision.**

1. Delivery is at least once, in order for each record, retried for 24 hours; then the webhook pauses and Owners and Admins are told. The log is kept for 30 days.
2. Webhooks use at most 3 of a worker's 5 job slots and one workspace 2, so that a slow receiver can't hold up reminders.
3. Only events after a webhook was made are sent. `meeting.booked` is sent since booking pages exist, without the meeting's notes; `invoice.paid` follows with its feature.

**[OPEN]** One event that a receiver always refuses pauses the whole webhook. There is no way to replace a lost secret but to make a new webhook.

**Status.** Proposed defaults, chosen under the owner's instruction of 2026-12-31 to take product ownership. Each can be changed.

## D245 · Support tickets · 2027-01-01

**Decision.**

1. A ticket opens by hand, from a conversation or from mail to a support inbox. The requester is the contact who wrote, not one in copy.
2. Only the customer's reply reopens a resolved ticket; it closes by itself after 7 days. Mail after that starts a new ticket that points to the old one.
3. Inbox settings for tickets belong to Support, so Conversations knows nothing of tickets.

**[OPEN]** Categories (only "General" exists), and whether automatic replies and bounces may reopen a ticket.

**Status.** Proposed defaults, chosen under the owner's instruction of 2026-12-31 to take product ownership. Each can be changed.

## D246 · Booking pages · 2027-01-01

**Decision.**

1. One page for each member and each team, closed but never deleted, with up to 10 meeting types. Its address keeps working when the workspace is renamed.
2. Visitors use `/public/booking-pages` and `/public/bookings/{token}`. A closed page says so. A suspected bot is refused openly, because a person would otherwise wait for a meeting that does not exist.
3. A visitor is matched to an active contact, then an active lead, and otherwise becomes a new lead of the host.
4. Free time around two meetings is shared: the longer one counts, not the sum. A team's turn goes to the free member booked longest ago.
5. Each email has a new link; only its hash is stored. Links work until the meeting starts.

**[OPEN]** Pages offer up to 90 days but linked calendars give busy times for 60. The limits of 5 bookings an hour for each address, 50 for each page and 10 moves for each booking. Whether every attendee may read the visitor's details in the notes.

**Status.** Proposed defaults, chosen under the owner's instruction of 2026-12-31 to take product ownership. Each can be changed.

## D247 · Ticket targets and business hours · 2027-01-01

**Decision.**

1. New targets count for tickets made, or given another priority, after the save. New business hours and a new time zone also move open tickets.
2. Without business hours there are no targets. Each weekday has one opening.
3. The first-response clock runs on while a ticket waits for the customer, and stops when it is solved without a reply.
4. Warnings and misses go to the assignee, or to the managers of the ticket's team. A miss is dated to when it was due.

**[OPEN]** Whether new targets apply to tickets already open (built: no). Who hears about a ticket with no assignee and no team (built: nobody). Whether Folio suggests values (built: no).

**Status.** Proposed defaults, chosen under the owner's instruction of 2026-12-31 to take product ownership. Each can be changed.

## D248 · Ticket queue and support report · 2027-01-01

**Decision.**

1. The queue opens with the least time left first. Views are presets of its filters.
2. The report needs `tickets.read`, covers tickets made in the period as they stand now, and shows the counts behind each share. A miss stays in it after the priority changes.
3. The ticket page shows the last five messages; answering stays in the inbox.

**[OPEN]** Report times include nights and weekends, while targets count business hours.

**Status.** Proposed defaults, chosen under the owner's instruction of 2026-12-31 to take product ownership. Each can be changed.

## D249 · Platform settings · 2027-01-01

**Decision.**

1. Settings are read from the database at every use, never cached, so the API and the worker follow a change at once. A missing or unreadable value falls back to the default or the server's environment.
2. If the settings cannot be read, the list of allowed networks is open, so that nobody is locked out. `ADMIN_ALLOWED_IPS` in the proxy still protects the console.
3. New values count for new sessions, passwords and subscriptions. Email settings take effect only after a test email was accepted. The mail server's login stays on the server.
4. A blocked domain stops self-registration only, not an invitation by a business. `reset-security` on the server lifts a lock-out.

**[OPEN]** "By invitation" and "Closed" behave the same today. Whether a notice that is switched on again tells what happened meanwhile (built: partly).

**Status.** Proposed defaults, chosen under the owner's instruction of 2026-12-31 to take product ownership. Each can be changed.

## D250 · Consent · 2027-01-01

**Decision.**

1. Consent is kept for each person and channel with source, member, time and history. Everyone who sees the record may change it.
2. In a merge or a conversion a "no" wins. After a conversion the contact holds the answer.
3. Undoing a merge is refused only when an answer that the merge moved or compared has changed since.

**[OPEN]** Whether a form, import or booking may replace an unsubscribe (built: any system change may). Whether someone without an answer may get marketing email (W10). While a merge runs, the other contact's "no" does not count yet; campaigns must wait for it. Nothing sends by consent today.

**Status.** Proposed defaults, chosen under the owner's instruction of 2026-12-31 to take product ownership. Each can be changed.

## D251 · Segments · 2027-01-01

**Decision.**

1. Segments have a page of their own under Customers, so that no screen promises campaigns. The module "Marketing" can now be sold; plans that exist do not gain it by themselves.
2. Segments are shared by everyone with `segments.manage` (Owner, Admin, Manager). Counts hold only people the asker can see and are never stored, so two members can see different numbers.
3. A segment whose field is gone stays listed as "Needs attention" and holds nobody.

**[OPEN]** Whether a custom role can hold `segments.manage` (built: no); decided with campaigns in M27-C02.

**Status.** Proposed defaults, chosen under the owner's instruction of 2026-12-31 to take product ownership. Each can be changed.

## D252 · Linked calendars, meetings by hand and tabs · 2027-01-01

**Decision.**

1. Linked calendars keep busy times 91 days ahead: the 90 a page may offer plus one. This settles the first open point of D246. Cost: two Google requests for each sync instead of one, and up to 38 Outlook pages instead of 25.
2. A meeting made or moved by hand takes the same lock as a visitor's booking. The member is never refused; the visitor is told the time is taken.
3. Tabs and the Settings navigation stay in one row that scrolls sideways, with the chosen one in sight.

**Status.** Proposed defaults, chosen under the owner's instruction of 2026-12-31 to take product ownership. Each can be changed.

## D253 · Looking at segments without changing them · 2027-01-02

**Decision.** `segments.read` shows segments and their counts. Owners, Admins and Managers hold it as before; a custom role can be given it. Building segments stays with `segments.manage`. The demo visitor gets `segments.read`, and the demo company has three segments and answers about consent.

**Why.** The demo could not show the page at all, since the only right to see it was the right to change it.

**Status.** Proposed default, chosen under the owner's instruction of 2026-12-31 to take product ownership. It can be changed.

## D254 · Waves 1 and 2 approved, and the prices of the three plans · 2027-01-02

**Context.** The owner approved waves 1 and 2 and set the prices.

**Decision** (owner).
1. **Waves 1 and 2 are approved**: M23-C01 and C02, M25-C01, M26-C01 to C03, M27-C01, M28-C01 to C03, M30-C01 and C02, M34-C17 and C18 (D240 to D253). The defaults in those decisions stand and can still be changed.
2. **Three plans: 0, 15 and 29 USD.**

**Reading** (agent). The prices are per seat and month, as BR-BIL-001 sells plans, for Starter, Growth and Business in that order. Growth stays the default. The plans stay marked as samples because the owner has not confirmed their limits; the mark keeps a live Stripe key from starting.

**Still open.** Limits; yearly prices. A new business starts a trial of Growth and becomes read-only when it ends, until someone chooses a plan, the free one included. Recommended: move it to Starter by itself, and ask for no card there.

**Consequences.** The plan file only sets up a server without plans of its own. Where plans were written in the platform admin, they are changed there.

**Status.** Accepted by the owner; the reading can be changed.

## D255 · Public sales example and sample plan comparison · 2027-01-02

**Context.** The owner requested a landing page refresh with a pricing example and selected USD 0, 15 and 29 per seat per month for Starter, Growth and Business. This request supersedes the instruction to omit example prices in D219.

**Choice.** The public homepage shows a four-deal example from the fictional Fernhill & Wren workspace. Visitors can compare pipeline and forecast, then select a team size. Both public pages use the same sample rates and limits. The suggestion is the lowest monthly cost that fits the selected seat count.

**Alternatives and consequences.** A fixed price list would leave visitors to calculate totals. Reading the authenticated plan endpoint would require a different access policy. Public examples run locally in the browser, without identifying a workspace or starting checkout. Revisit the example when plan terms change. The demo sign-in flag, billing configuration, entitlements and deployment remain separate.

**Status.** In review. The owner selected the illustrative prices. Final plan limits and yearly prices remain open.

## D256 - Platform admin proxy access - 2027-01-02

Status: In review. The owner requested removal of the IP restriction. Deployment needs separate approval.

Remove the mandatory proxy network list from the optional admin release. Existing ADMIN_ALLOWED_IPS values will no longer restrict access after rollout. The API still checks the networks configured in Platform Settings, authentication, rate limits and role permissions. If the application list is empty or unavailable, anyone can reach sign-in and repeated attempts can lock accounts. This revises the proxy rule in D231 and the assumption in [deployment section 4.1](architecture/deployment.md#41-operator-console). Review that rule before rollout. D237 describes the original staging configuration.
