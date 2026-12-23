# Post-MVP consistency review and release plan (session S11)

Status: Proposed 2026-12-21 (D137), written under D128. The owner reviews this document with D129 to D136.

This is the last session of the post-MVP design batch. It checks that sessions S1 to S10 fit together, sets the release plan, and lists for the owner every recommendation that was applied without a fresh answer (§4) and every question still open (§5).

## 1. Sessions covered

| Session | Owning documents | Decision | Milestone |
|---|---|---|---|
| S1 Platform | [Platform](../modules/platform/specification.md) | D108 (Accepted), D107 (Proposed, gated by S-A), signal stream D132 | M12 |
| S5 Integrations | [Integrations](../modules/integrations/specification.md) | D119 (Approved) | M12, M13 |
| S8a Lead capture | [Acquisition](../modules/acquisition/specification.md) | D121 to D127 (Approved) | M13 |
| S2 Customization | [Customization](../modules/customization/specification.md) | D129 | M14 |
| S3 Data transfer | [Data transfer](../modules/data-transfer/specification.md) | D130 | M15 |
| S4 Workspace W1 | [Tenancy](../modules/tenancy/specification.md), [Customers](../modules/customers/specification.md) (merge) | D131 | M16 |
| S6 Files and notifications | [Files](../modules/files/specification.md), [Notifications](../modules/notifications/specification.md), Platform §20 | D132 | M17 |
| S7 Communication | [Conversations](../modules/conversations/specification.md), Integrations (personal connections) | D133 | M18 |
| S8b Capture and API | Acquisition, Integrations, [Leads](../modules/leads/specification.md) (scoring) | D134 | M19 |
| S9 Automation | [Automation](../modules/automation/specification.md) | D135 | M20 |
| S10 Sales operations | [Sales operations](../modules/sales-operations/specification.md) | D136 | M21 |
| S11 This review | This document, [prompt M22](../implementation-plan.md) | D137 | M22 |

Mockups for every new screen: [design/mockups](../../design/mockups/index.html), groups "Post-MVP" (20 pages, each marked Proposed).

## 2. Cross-checks performed

| Check | Method | Result |
|---|---|---|
| Dependency direction | Every "Required" and "Offered" interface in each section H compared with the [module registry](../architecture/module-registry.md) layers | Three violations found and fixed in this session: Data transfer and Notifications defined B2 kinds that lower modules would have imported (moved to the Platform registry); Tenancy's `record-archived` B2 kind made Tenancy a caller of higher modules (now a Tenancy public call that owners make downward) |
| Events (D28) | Every event in [event catalog §2b](../architecture/event-catalog.md) has a named consumer; every consumer lists the event | Fixed: `EVT-automation.rule-paused.v1` would have had Notifications (lower) consume Automation (higher); replaced by a direct `notify` call. Membership deactivation now lists Integrations, which owns personal connections |
| Delegation (D117) | Automation actions compared with the delegable-action list | Fixed: `assign-owner` was allowed on contacts, companies and deals; limited to leads |
| Permissions | Each new permission appears in the Tenancy catalogue additions and in a criterion | Pass |
| Foreign keys and tenancy | Each new table carries `workspace_id`, composite foreign keys and RLS in section F | Pass |
| Threat model | Each TM-100 to TM-159 row cites a criterion; each spec's section K links to its [threat-model](../architecture/threat-model.md) section | Pass |
| Traceability | `node scripts/check-docs.mjs`: every REQ has a criterion, every criterion one chore, every TC a chore | Pass (see review log) |
| Roadmap order | Milestones M14 to M21 follow D117: S2, S3, S4, S6, S7, S8b, S9, S10 | Pass |
| Scope (D104) | No "Build later" item from [scope](../product/scope.md) appears in a session | Pass; the messaging channel, live chat, IMAP, tax and e-signature remain out |

Gaps recorded and not fixed (they need the owner or a later step): the provider verification notes for Gmail and Microsoft (block M18-C04 and C05), the spikes in §5, and the independent CAP-042 review.

## 3. Release plan

1. Build in the D117 order: M12, M13, then M14 to M21, each milestone after its specification is accepted (D15).
2. **Waves.** W1 is M14 to M16, W2 is M17 and M18, W3 is M19 and M20, W4 is M21.
3. At the end of each wave the owner holds a checkpoint and may release to real customers early. The recommendation is to **release only after W4**, after M22 (security review, load test, release).
4. Real customers also need the MVP release blockers closed: hosting (D08), the email provider (D11), and W10 (jurisdiction, retention, erasure waiting period).

## 4. Recommendations applied under D128

The owner accepts or changes each one. A change goes back to the owning document through change management.

| # | Recommendation applied | Where |
|---|---|---|
| 1 | At most 100 custom fields per entity; 50 saved views per member | Customization BR-CFG |
| 2 | Lead lifecycle stages seeded with the current statuses; editable labels only | Customization |
| 3 | Import duplicates are skipped and reported, never merged or overwritten | Data transfer BR-DAT |
| 4 | Import files at most 5 MiB and 10,000 rows | Data transfer |
| 5 | Staged import cells and large exports kept 7 days | Data transfer BR-DAT-012, TM-111 |
| 6 | Record merge with undo | Customers BR-CUS-026 |
| 7 | CAP-042 (teams and record access) kept last in W1 | Tenancy, prompt M16 |
| 8 | Malware scanning mandatory before a file can be downloaded | Files |
| 9 | Internal notes on conversations; no private inboxes (D113) | Conversations |
| 10 | No IMAP; Gmail and Microsoft only | Conversations, Integrations |
| 11 | Spam control on public forms: honeypot and signed time token, then the B6 guard | Acquisition BR-ACQ |
| 12 | Consent checkbox with the workspace's own wording | Acquisition BR-ACQ-018 |
| 13 | API keys live at most 1 year; at most 20 active keys per workspace | Integrations BR-INT |
| 14 | Automation cannot move deal stages or send email | Automation |
| 15 | At most 200 rules; runaway limits: depth 3, 60-second cooldown, 1,000 runs per hour per workspace, 300 per rule | Automation |
| 16 | Quotes have no tax lines; acceptance is recorded by a member | Sales operations |
| 17 | Quote defaults: prefix `Q-`, validity 30 days, link expiry margin 30 days | Sales operations BR-SOP-006 |
| 18 | Release after W4 with a checkpoint per wave | §3 |

## 5. Still open

| Item | Proposed value | Blocks |
|---|---|---|
| Tags per workspace | 500 | Nothing |
| Export caps: rows per export, exports per member per hour | 100,000 and 10 | M15 export chore |
| Import rate limits per workspace | none proposed | M15 |
| Merge undo window | 24 hours | M16-C02 |
| Share semantics: read or edit, who may share, team grantees | read and edit; owner and Admins | M16 |
| Custom roles per workspace | 20 | M16 |
| File size and workspace quota | 25 MiB and 5 GiB, built as settings (D199) | Nothing |
| Notification retention | 90 days read, 180 unread | Retention job only |
| Conversation body and initial history | 1 MiB and 30 days | M18 |
| Gmail and Microsoft verification notes | to be written | M18-C04, M18-C05 |
| Public API deprecation period | none proposed | M19-C02 |
| Automation run history retention | 90 days | Retention job only |
| Quote numbering and tax (jurisdiction) | none | Real customers in regulated markets |
| W10: jurisdiction, retention, erasure waiting period | none | M11, real customers |
| Spikes S-A, S-B (passed, D201), S-E from the [architecture](../architecture/post-mvp-architecture.md) | to run | The chores that cite them |
| Independent review of CAP-042 | to schedule | M16 last chore |

## 6. Owner decisions requested

Accept or change D129 to D137 as one batch (D128), together with the Proposed platform decisions D107, D108, D111 and D112 wherever they are still Proposed. Then answer the items in §5 that block the next milestone.

## 7. Expansion batch (D138)

Added 2026-12-21 after the owner compared Folio with a full feature list. Every missing feature is now designed and Proposed.

| Feature (owner's priority) | Where | Decision | Milestone | Mockups |
|---|---|---|---|---|
| MFA (P0) | [Identity](../modules/identity/specification.md#expansion-multi-factor-authentication-proposed-d139) | D139 | M23 | `account-security.html` |
| Billing and subscription (P0) | [Billing](../modules/billing/specification.md) | D140 | M24 | `settings-billing.html` |
| WhatsApp and templates (P0, P1) | [Conversations](../modules/conversations/specification.md#expansion-whatsapp-channel-and-templates-proposed-d141) | D141 | M25 | `inbox-whatsapp.html`, `settings-templates.html` |
| Calendar (P1) | [Calendar](../modules/calendar/specification.md) | D142 | M26 | `calendar.html`, `booking-public.html` |
| Marketing (P1) | [Marketing](../modules/marketing/specification.md) | D143 | M27 | `campaigns.html`, `campaign-editor.html` |
| Customer support (P2) | [Support](../modules/support/specification.md) | D144 | M28 | `tickets.html` |
| Invoices (P2) | [Sales operations](../modules/sales-operations/specification.md#expansion-invoices-and-payments-proposed-d145) | D145 | M29 | `invoice-detail.html` |
| Staff performance (P1), third-party apps (P1) | [Analytics](../modules/analytics/specification.md#expansion-staff-performance-report-proposed-d146), [Integrations](../modules/integrations/specification.md#expansion-outbound-webhooks-proposed-d146) | D146 | M30 | `reports-team.html`, `settings-webhooks.html` |
| AI assistant (P2) | [Assistant](../modules/assistant/specification.md) | D147 | M31 | `deal-assistant.html` |
| Website builder (P3) | [Sites](../modules/sites/specification.md) | D148 | M32 | `sites.html`, `site-editor.html` |

**Checks.**

| Check | Result |
|---|---|
| Dependency direction | Pass. Lower modules read plan limits through a Platform `entitlements` port that Billing implements. Support observes conversations through a B2 kind in the Platform registry. Consent lives in Conversations, below Marketing. The Assistant is at the top and nothing depends on it |
| Events (D28) | Pass. Each new event has a named consumer ([event catalog §2c](../architecture/event-catalog.md#2c-proposed-expansion-events-d138)). Contracts live in `packages/events`, so a consumer never imports the producer |
| Threats | TM-160 to TM-197 in [threat model §3q–§3x](../architecture/threat-model.md#3q-threats-to-multi-factor-authentication), each verified by a criterion |
| Traceability | `scripts/check-docs.mjs`: each new requirement has criteria, each criterion has one chore (M23 to M32) and a test |
| Scope | New capabilities CAP-044, 055, 056, 066, 095, 128. Accounting, card storage, own mail servers, SMS, telephony and e-signature stay outside |

**Release plan.** Billing (M24) is built right after M12 (D149). Then waves E1 (M23, M25), E2 (M26, M27) and E3 (M28 to M32), then M33. The full order is in the [implementation plan](../implementation-plan.md#build-order).

**Applied recommendations** (the owner accepts or changes them):

| # | Recommendation | Where |
|---|---|---|
| 19 | TOTP only, with no SMS codes and no passkeys yet | D139 |
| 20 | Provider-hosted billing (Stripe recommended); never delete data for non-payment; read-only lock | D140 |
| 21 | WhatsApp Cloud API first; Messenger and live chat stay out | D141 |
| 22 | Calendar reads busy times only | D142 |
| 23 | No open tracking; marketing on a separate sending domain | D143 |
| 24 | No customer portal and no surveys | D144 |
| 25 | Invoices without tax until the jurisdiction answer | D145 |
| 26 | Webhooks for a closed event list; no marketplace | D146 |
| 27 | Assistant off by default; actions only after confirmation; Anthropic Claude recommended | D147 |
| 28 | Fixed blocks with no custom code; cookie-free visit counts | D148 |

**Still open** (beyond §5):

| Item | Blocks |
|---|---|
| Plans, prices, limits, trial and grace length; payment provider | M24 |
| WhatsApp verification note and Meta business verification | M25-C02 |
| Google and Microsoft calendar verification notes | M26-C02 |
| Consent law: may people with unknown consent receive email (W10); email provider and sending rate | M27-C02 |
| Invoice numbering and tax (jurisdiction) | M29-C01 |
| Payment provider for workspaces' own invoices | M29-C02 |
| AI provider data terms (zero retention, region); credit price | M31-C01 |
| Pages domain and custom-domain TLS (D08) | M32-C02, C03 |
| MFA recovery without codes (operator process) | Nothing; until then the user must use recovery codes |
| Ticket auto-close delay; suggested SLA values | Nothing |
