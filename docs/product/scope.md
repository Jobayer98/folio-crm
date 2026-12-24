# Product scope: capability catalogue and release plan

Status: Accepted 2026-12-04 (D24: gate decisions G1–G8 accepted as recommended). Post-MVP and Advanced rows are designed to charter depth only and need separate approval before implementation (D15). Post-MVP roadmap corrected 2026-12-21 to apply D104 and D117.
Purpose: the single list of everything Folio might do, each with its release class and the attributes needed to prioritize it.
Depends on: [vision](vision.md) (`OBJ-*`, `P-*`), [requirements](../requirements.md) (`R01`–`R15`), [decisions](../decisions.md) D15, D20, D21.
Authoritative for: capability IDs (`CAP-*`), release classification and Post-MVP ordering. Not for: detailed behaviour ([requirements](../requirements.md), module specifications) or milestone status ([progress](../progress.md)).

## In plain terms

- **The MVP does not change.** It is the owner's confirmed Build-now list: 20 capabilities (CAP-001–CAP-020) plus 3 supporting ones (CAP-021–CAP-023), all already planned in milestones M01–M10. Workspace erasure (CAP-032) is planned in M11, before real customers ([Post-MVP roadmap](#post-mvp-roadmap)).
- **Everything else is ordered into four Post-MVP waves** that build on each other: first getting data in and out, then communication, then lead acquisition, then automation. The lead capture part of communication and acquisition is taken first (D117), and all four waves come before real customers (D104). Billing's place depends on the business model.
- **Some things should never be built inside Folio**, such as accounting, payment processing and bulk email sending. Folio would integrate with specialist services instead.
- **Eight decisions are needed from the owner** to close Phase 1. Each has a recommendation ([list](#decisions-needed-at-the-phase-1-gate)).

Under D15, Post-MVP and Advanced capabilities are designed only to charter depth and are not built without a separate approval.

## Release classes

| Class | Meaning | Design depth (D15) |
|---|---|---|
| **MVP** | Smallest complete, secure CRM for the manual lead-to-won-deal workflow. Confirmed by the owner 2026-12-04 | Full module specification |
| **MVP-supporting** | Not a user feature, but required to ship the MVP safely | Full specification |
| **Post-MVP W1–W4** | Productivity, communication, acquisition and automation for the target segments, in dependency order | Boundary charter |
| **Advanced** | Larger organizations, high volume, enterprise needs, AI | Catalogue entry only |
| **Outside** | Should not be built in Folio. Integrate if needed | Note only |
| **Gate** | Undecided. Needs an owner decision at the Phase 1 gate | Recommendation given |

**Complexity** (Cx) is relative: S (days), M (about a milestone chore set), L (a milestone), XL (several milestones or new infrastructure). **Ops cost** is the added running and support burden: Low, Med or High. Neither is an estimate.

## MVP (confirmed)

| ID | Capability | Value and users | Req | Depends on | Cx | Security notes | Ops |
|---|---|---|---|---|---|---|---|
| CAP-001 | Accounts: sign-up, email verification, sign-in, sessions, password reset | Everyone needs safe access (all personas) | R01 | — | M (built) | Account takeover, enumeration, token replay | Low |
| CAP-002 | Workspaces: create with owner, switch, name, currency, timezone | P-01 sets up a private space (OBJ-05) | R02 | CAP-001 | M | Tenant isolation root; RLS | Low |
| CAP-003 | Membership: invite by email, accept once, deactivate, last-owner protection | P-01, P-04 manage staff; history stays when people leave | R02 | CAP-002, CAP-021 | M | Invitation token theft; privilege escalation | Low |
| CAP-004 | Fixed roles and teams with manager scope | P-02 sees their teams; P-03 sees own records | R03 | CAP-003 | L | Broken access control is the main risk | Low |
| CAP-005 | Audit trail of critical changes, with an authorized audit list | P-04, P-01 can answer "who changed this?" | R14 | CAP-002 | M | Redaction; append-only; restricted reading | Low |
| CAP-006 | Companies: create, edit, archive | P-03 keeps customer organizations | R04 | CAP-004 | M | Record-level visibility | Low |
| CAP-007 | Contacts: create, edit, archive, link to a company, unique active email | P-03 keeps people and how to reach them | R04 | CAP-006 | M | Personal data; enumeration via uniqueness errors | Low |
| CAP-008 | Duplicate suggestions for contacts (never auto-merge) | Fewer duplicates without data loss | R04 | CAP-007 | S | Suggestions must not reveal invisible records | Low |
| CAP-009 | Leads: manual capture, assignment, qualification, disqualification | OBJ-01: every enquiry owned and tracked | R05 | CAP-004 | M | Assignment rules; no self-claiming | Low |
| CAP-010 | Lead conversion into contact, optional company and optional deal | OBJ-02: no retyping, conversion once | R06 | CAP-007, CAP-009, CAP-012 | L | Atomicity; idempotency; reuse must not overwrite | Low |
| CAP-011 | Pipelines and stages: names, order, probabilities, archive rules | P-01, P-04 fit the process to the business | R07 | CAP-004 | M | Admin-only configuration | Low |
| CAP-012 | Deals: create, edit, contacts with one primary, history | P-03 tracks opportunities | R08 | CAP-011, CAP-007 | L | Version conflicts; stage validity | Low |
| CAP-013 | Kanban board: move, reorder, close won or lost, reopen | OBJ-04: the pipeline at a glance | R08 | CAP-012 | L | Concurrency; loss reason; history integrity | Low |
| CAP-014 | Activities (call, email, meeting, note) and the related timeline | History stays with the business (problem 4) | R09 | CAP-006, CAP-007, CAP-009, CAP-012 | M | Timeline must not leak hidden records | Low |
| CAP-015 | Tasks: assignee, due date, priority, complete, cancel, overdue | OBJ-03: follow-ups happen | R10 | CAP-014 | M | Assignee must be allowed to see the target | Low |
| CAP-016 | Email reminders for tasks: schedule, reschedule, cancel, retry | OBJ-03 | R11 | CAP-015, CAP-021, CAP-022 | L | Revalidate recipient before sending | Med |
| CAP-017 | One onboarding task when a deal is won, at most once (D06) | Hand-off after a win is never forgotten | R11 | CAP-013, CAP-015, CAP-022 | S | — | Low |
| CAP-018 | Filters: nested AND/OR on standard fields, sorting, cursor pages | P-02, P-03 find the right records | R12 | CAP-006–CAP-015 | L | Scope ANDed outside the user's filter; injection | Low |
| CAP-019 | Global search across records the user may see | Fast lookup | R12 | CAP-018 | M | No counts or hits from invisible records | Med |
| CAP-020 | Dashboard and reports with written metric definitions | OBJ-04, P-01, P-02 | R13 | CAP-013, CAP-009 | L | Same visibility as lists; numbers must match definitions | Med |
| CAP-021 | Transactional email: verification, reset, invitation, reminders | MVP-supporting | R01, R02, R11 | Provider (D11) | M | Link tokens; no tracking pixels | Med |
| CAP-022 | Reliable background processing: outbox, worker, retry, replay | MVP-supporting | — | — | L | Tenant context from persisted events only | Med |
| CAP-023 | Deployment, monitoring, backups and tested restore | MVP-supporting | R15 | Hosting (D08) | L | Secrets, private network, encrypted backups | High |

## Gate items (owner decides at the end of Phase 1)

Each is absent from the confirmed lists, yet the design brief or a workflow needs it. The recommendation is in the last column and in the [decisions list](#decisions-needed-at-the-phase-1-gate).

| ID | Capability | Value and users | Depends on | Cx | Security notes | Ops | Recommendation |
|---|---|---|---|---|---|---|---|
| CAP-030 | CSV import of companies, contacts and leads, with mapping, validation and duplicate handling | Businesses arrive with spreadsheets (P-01, P-04). A likely adoption blocker | CAP-007, CAP-009, CAP-022 | L | Large uploads, CSV formula injection, partial failure, tenant-scoped jobs | Med | Post-MVP W1, first item |
| CAP-031 | CSV export of filtered lists | Take data elsewhere; reporting in spreadsheets | CAP-018 | M | Export is a bulk exfiltration path: permission, audit, rate limit | Low | Post-MVP W1 |
| CAP-032 | Owner-initiated workspace export and deletion | Data portability and erasure; trust | CAP-002, all owners | L | Irreversible; must cover backups and retention | Med | Release-gating **before real customers** if legal review requires it; otherwise Post-MVP W1. Needs the jurisdiction answer |
| CAP-033 | Tags on records | Lightweight grouping without custom fields | CAP-018 | S | Tag names visible across the workspace | Low | Post-MVP W1 |
| CAP-034 | Merge duplicate contacts or companies | Clean data after import | CAP-008 | M | Irreversible; must re-point every reference and audit it | Low | Post-MVP W1 |
| CAP-035 | File attachments on records | Proposals, contracts, student documents | Object storage (new infrastructure) | L | Malware scanning, content-type checks, quotas, signed URLs | High | Post-MVP W2 |
| CAP-036 | In-app notifications (assigned to me, due today) | Faster response than email | CAP-015 | M | Per-user scoping | Med | Post-MVP W2 |
| CAP-037 | Platform operator capabilities: suspend workspace, aggregate counts | P-06 can act on abuse or non-payment | CAP-002, CAP-005 | M | Highest-privilege path: separate auth, audit, no tenant record reading | Med | No operator UI in the MVP. Post-MVP charter. Emergency suspension by a documented, audited manual procedure only if the business model needs it. **Accepted 2026-12-24 (D205):** the full [operator console](../modules/operator-console/specification.md) |
| CAP-038 | Product usage analytics (events, funnels) | Measure adoption (vision §7) | — | M | Privacy, consent, third-party processors | Med | Post-MVP W2, after a privacy review |

## Post-MVP (proposed waves, boundary charters only)

Waves follow dependencies: data quality before communication, a shared integration platform before any provider, custom fields before forms and field mapping, records and routing before automation.

| ID | Capability | Value and users | Wave | Depends on | Cx | Security notes | Ops |
|---|---|---|---|---|---|---|---|
| CAP-040 | Custom field definitions and values; dynamic forms | Segment-specific data without code (education, travel) | W1 | Field registry (MVP), CAP-018 | XL | Typed validation, no executable config, query-compiler safety | Med |
| CAP-041 | Saved views (filters, columns, sort) | Repeatable lists for P-02, P-03 | W1 | CAP-018, CAP-040 | M | Revalidate permissions on every use | Low |
| CAP-042 | Departments, custom roles, record sharing (D21) | Multi-department organizations | W1 | CAP-004 | XL | Policy model change; escalation risk | Low |
| CAP-043 | Bulk reassignment of a member's records and open tasks (added by D29, W7) | Fast hand-over when someone leaves (P-01, P-02, P-04) | W1 | CAP-004, every record owner | L | Must respect the reassigner's scope in every module; partial completion visible and resumable | Low |
| CAP-044 | Multi-factor authentication (authenticator app) and a workspace MFA policy | Protects accounts from stolen passwords | E1 (D138) | CAP-001 | M | Secret encryption, replay, recovery | Low |
| CAP-050 | Integrations platform: provider registry, OAuth connections, credential vault, webhook intake, connection health | Foundation for every provider | W2 | CAP-022 | XL | Token encryption and rotation, SSRF, webhook signatures, replay | High |
| CAP-051 | Email sync: Gmail, Outlook and other providers to be verified | Communication history without copy-paste | W2 | CAP-050, CAP-052 | XL | Mailbox scopes, personal mail leakage, attachment scanning | High |
| CAP-052 | Unified conversations and shared inboxes, with assignment and team routing | P-02 routes enquiries; P-03 replies in one place | W2 | CAP-050, CAP-004 | XL | Message visibility per inbox and record | High |
| CAP-053 | Email and message templates; send from Folio; delivery tracking | Consistent, fast replies | W2 | CAP-051 or CAP-021 | M | Template injection; tracking and privacy | Med |
| CAP-054 | WhatsApp, Messenger and live chat channels | Segments that sell over messaging apps (travel, education) | W2–W3, by D20 | CAP-050, CAP-052 | XL | Provider policies, consent, business verification | High |
| CAP-055 | Calendar, calendar sync (free/busy only) and booking pages | Customers book meetings without email ping-pong | E2 (D138) | CAP-014, CAP-050 | L | Public booking endpoint; personal calendar privacy | Med |
| CAP-056 | Outbound webhooks for third-party apps | Connect Zapier, Make and own tools | E3 (D138) | CAP-050, CAP-062 | M | SSRF, signing | Low |
| CAP-060 | Web lead-capture forms | Website enquiries become leads | W3 | CAP-009, CAP-040 | M | Spam and bot abuse, public endpoint | Med |
| CAP-061 | Webhook and API lead ingestion with field mapping | Any source can create leads | W3 | CAP-050, CAP-040, CAP-062 | L | Per-workspace keys, signature checks, idempotency | Med |
| CAP-062 | Public API and per-workspace API keys | Customers connect their own tools | W3 | CAP-004 | L | Key scoping, rate limits, audit | Med |
| CAP-063 | Ad-platform lead sync (Meta, Google, TikTok), to be verified against provider documentation | Paid-campaign leads arrive instantly | W3 | CAP-050, CAP-061 | L each | Provider tokens, data-use terms | High |
| CAP-064 | Lead source tracking and campaign attribution | Know which spend works | W3 | CAP-009, CAP-061 | M | — | Low |
| CAP-065 | Rule-based lead scoring | Prioritize hot leads | W3 | CAP-040 | M | Explainable, no hidden data use | Low |
| CAP-066 | Segments and marketing campaigns (email through a provider, WhatsApp templates) | Reach customers who opted in | E2 (D138) | CAP-054, CAP-040 | L | Consent, unsubscribe, sender reputation | Med |
| CAP-070 | Assignment and routing rules | Leads reach the right person automatically | W4 | CAP-004, CAP-009 | M | Rules must respect visibility and active membership | Low |
| CAP-071 | Workflow automation: trigger, condition, action, scheduled rules (replaces the fixed CAP-017 rule) | Less manual follow-up admin | W4 | CAP-022, CAP-040 | XL | Loops, runaway jobs, action authorization | Med |
| CAP-080 | Subscription billing, plans and entitlements | Charge for the service | Depends on business model | Payment provider | L | PCI scope kept with the provider | Med |
| CAP-090 | Product and service catalog | Retail and service quotes | W4 | CAP-012 | M | — | Low |
| CAP-091 | Quotations from deals | Faster proposals | W4 | CAP-090, CAP-035 | L | Document generation, sharing links | Med |
| CAP-092 | Lightweight invoices from accepted quotes (owner listed invoicing as Build later) | Close the loop for small sellers | After W4 | CAP-091 | L | Legal invoice requirements vary by country | Med |
| CAP-093 | Payment integration (provider-hosted) | Get paid from a quote or invoice | After W4 | CAP-092, CAP-050 | M | No card data in Folio | Med |
| CAP-094 | Sales targets per member or team | P-02 tracks attainment | W4 | CAP-020 | M | — | Low |
| CAP-095 | Staff performance report | Managers compare reps fairly | E3 (D138) | CAP-020 | S | Visibility in numbers | Low |
| CAP-100 | Customer support tickets | Service after the sale | After W4 | CAP-052 | XL | Customer-facing portal is a new trust boundary | Med |
| CAP-101 | Customer lifecycle stages and segmentation | Distinguish prospects from customers | W1–W2 | CAP-040, CAP-018 | M | — | Low |
| CAP-110 | Native mobile app | Sellers on the move (responsive web covers the MVP) | Late | Stable public API (CAP-062) | XL | Device token storage | High |

### Post-MVP roadmap

Approved 2026-12-05 (D41). It sets order and gates only: no dates, sizes or commitments. The target for the real-customer release is M10, M11 and W1 to W4 (D104). Design and build take lead capture first, then W1, the rest of W2, the rest of W3 and W4 (D117; [post-MVP plan](../implementation-plan.md)). Whether a wave is released when it finishes or only after W4 is `[OPEN]` (D104 item 4). Nothing in a wave is built until its charter in [post-MVP charters](../modules/post-mvp-charters.md) has been raised to a full specification and approved (D15, D16).

| Step | Goal | Capabilities | Entry conditions |
|---|---|---|---|
| Before real customers | Erasure, and export if legal review requires it | CAP-032 ([roadmap M11](../implementation-plan.md#m11--customer-readiness)) | MVP released (M10); jurisdiction and retention answered; erasure waiting period set (W10) |
| Lead capture (first) | Leads arrive from a custom webhook and from ad platforms | CAP-050 and CAP-061 (the parts lead capture needs), CAP-063 | Platform blocks (M12); Integrations and Acquisition specifications approved (D119, D121); mappings target standard lead fields until CAP-040 |
| W1 Data in, data out | Get existing data in, keep it clean, fit it to the business | CAP-030 (first), CAP-031, CAP-033, CAP-034, CAP-040, CAP-041, CAP-042, CAP-043, CAP-101 (with W2) | Owner review of the released MVP ([roadmap assumptions](../implementation-plan.md#assumptions-still-to-confirm)) |
| W2 Communication | Conversations recorded without copy-paste | CAP-050 (first), CAP-051, CAP-052, CAP-053, CAP-035, CAP-036, CAP-038 (after privacy review), CAP-054 (by D20) | W1 built; CAP-050 specified before any provider |
| W3 Acquisition | Leads arrive from every source and are prioritized | CAP-062, CAP-060, CAP-061, CAP-063, CAP-064, CAP-065 | For what lead capture did not cover: W2's integration platform (CAP-050) and W1's custom fields (CAP-040) built |
| W4 Automation and selling | Less manual admin; quotes from deals | CAP-070, CAP-071, CAP-090, CAP-091, CAP-094 | W3 built |
| After W4 | Invoicing, payments, support, mobile | CAP-092, CAP-093, CAP-100, CAP-110 | Owner approval each; CAP-110 needs a stable public API |
| Business-model dependent | Charging for the service | CAP-080 | Business model decided (vision open question) |
| Billing (D149) | Charge for the service | CAP-080 | Right after the post-MVP foundation (M12); prices and payment provider decided |
| Expansion E1 (D138) | Safer sign-in, WhatsApp | CAP-044, CAP-054 (WhatsApp) | W4 and M22 done; Meta verification |
| Expansion E2 (D138) | Meetings and marketing | CAP-055, CAP-066 | E1 built; calendar verification notes; consent law (W10) |
| Expansion E3 (D138) | Support, invoices, insights, assistant, sites | CAP-100, CAP-092, CAP-093, CAP-095, CAP-056, CAP-120, CAP-128 | E2 built; jurisdiction for invoices; AI provider terms; pages domain (D08) |

## Advanced (catalogue only)

| ID | Capability | Why not sooner |
|---|---|---|
| CAP-120 | AI-assisted features: AI lead scoring, summaries, drafting replies | Needs trustworthy data and communication history first; privacy and cost review. Summaries, drafts and confirmed actions designed for expansion wave E3 (D147); AI lead scoring stays out |
| CAP-121 | Dedicated search engine and high-volume reporting | Only if PostgreSQL search misses measured targets |
| CAP-122 | Single sign-on (SAML or OIDC) and SCIM provisioning | Enterprise buyers only |
| CAP-123 | Configurable retention policies, audit export, legal hold | Enterprise and regulated customers |
| CAP-124 | Multiple currencies per workspace with exchange rates | D03 fixes one currency per workspace |
| CAP-125 | Data residency, multiple regions, high availability | D08 single server; needs measured demand |
| CAP-126 | Advanced forecasting and approval workflows | Builds on targets and automation |
| CAP-127 | Customer feedback and surveys | Builds on support and lifecycle |
| CAP-128 | Website builder: landing pages and funnels from fixed blocks | Designed in expansion wave E3 (D138, D148); built after support, invoices and the assistant |

## Outside the product boundary

Folio integrates with these rather than building them. Recommended; the owner confirms at the gate.

| Area | Why outside | Integration path |
|---|---|---|
| Accounting, ledgers, tax calculation | Regulated, country-specific, mature tools exist | Export or provider integration after CAP-092 |
| Payment processing and card storage | PCI scope and liability | Provider-hosted checkout (CAP-093) |
| Bulk marketing email sending infrastructure | Deliverability, anti-spam compliance and reputation management (campaigns themselves are CAP-066, D143) | Campaign records in Folio; sending through an email service provider |
| Telephony, call recording, dialers | Carrier infrastructure and recording-consent laws | Log calls as activities; integrate later |
| E-signature | Legal evidence requirements | Link signed documents to deals |
| Project delivery, HR, payroll, inventory | Different domains | None planned |

## Decisions needed at the Phase 1 gate

All eight were accepted as recommended on 2026-12-04 (D24). G3 still depends on the jurisdiction answer, G5's billing placement on the business model, and G8 on D20.

| # | Question | Recommendation (accepted) | Why |
|---|---|---|---|
| G1 | Approve the MVP boundary as CAP-001–CAP-023, unchanged | Approve | It is the confirmed list plus what is needed to ship it |
| G2 | When does CSV import (CAP-030) arrive? | First item of Post-MVP W1, not MVP | Not in the confirmed list, and it is a full milestone of work. Risk: real customers may struggle to start without it |
| G3 | Are workspace export and deletion (CAP-032) release-gating for real customers? | Yes, before onboarding real customers, unless legal review of the chosen jurisdiction says otherwise. Not needed for a demo | Personal data of prospects is stored. Depends on the jurisdiction question in the [vision](vision.md#open-questions-for-the-owner) |
| G4 | What operator capabilities does the MVP need (CAP-037)? | None beyond deploy, backup and restore. Post-MVP charter for an operator console | Keeps the highest-privilege path out of the MVP |
| G5 | Approve the Post-MVP wave order W1 → W4 | Approve, with billing (CAP-080) placed by business model: before W2 if Folio is sold commercially | Dependencies run in this order |
| G6 | Approve the outside-boundary list | Approve | Each needs specialist infrastructure or regulation |
| G7 | Invoicing and payments: "later" or "never"? | Lightweight invoices and provider-hosted payments later (CAP-092, CAP-093); accounting never | Keeps the owner's Build-later intent without becoming an accounting product |
| G8 | Email sync or messaging apps first in W2? | Email first, unless D20 prioritizes travel or education segments | Email suits the current MVP segments; messaging channels need provider verification and business approval steps |

After the gate, [requirements](../requirements.md#out-of-scope-for-the-mvp) and the [roadmap](../implementation-plan.md#scope) will link here instead of repeating their own scope lists (D17).
