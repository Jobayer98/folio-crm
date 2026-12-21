# Post-MVP plan (tracker)

> **Archived 2026-12-21 (D149).** Kept as a record. Do not plan or build from it: the [implementation plan](../implementation-plan.md) and the module specifications are current.


Status: Superseded by the implementation plan (D149).
Detail lives elsewhere: design in [post-MVP architecture](../architecture/post-mvp-architecture.md); reviews in [lead-capture plan](lead-capture-design-review.md) and [communication review](communication-design-review.md); decisions in [decisions](../decisions.md).

**How it works.** Each module is first **specified** (a design session that writes documents only and stops for your approval), then **built** (one chore at a time). Nothing is built before its specification is approved (D15). Real customers come after the MVP and W1 to W4 (D104).

**Batch written (D128, 2026-12-21):** S2 to S11 are written and Proposed (D129 to D137), waiting for one owner review. Start with the [consistency review](../planning/post-mvp-consistency-review.md): its §4 lists the recommendations applied and its §5 the open questions. The expansion batch (D138, milestones M23 to M33) is in its §7.

Status values: ⬜ not started · 🔵 in progress · 🟡 waiting for you · ✅ done

## 1. Finish the MVP

| # | Step | Waits on | Status |
|---|---|---|---|
| A1 | M10-C04 Production deployment | Your deployment | 🟡 |
| A2 | M11 Workspace erasure | Erasure waiting period and retention (W10); backup location (D08) | 🟡 |

## 2. Specify (design sessions)

| # | Session | Delivers | Needs first | Status |
|---|---|---|---|---|
| S0 | Program architecture | Principles, shared pieces, session order | — | ✅ decisions accepted (D104, D105, D113–D117); document stays the program reference |
| S1 | Platform pieces | Actor kinds, participant registry, blob store, safe HTTP client, vault, public guard, inbound ledger, condition engine ([Platform §12–§19](../modules/platform/specification.md#12-principal-kinds-b1-req-plt-020)) | S0 | ✅ accepted (D117) |
| S2 | Customization | Custom fields, option sets, tags, saved views, lifecycle stages | S1; spike S-A | 🟡 written, Proposed (D129) |
| S3 | Data transfer | Import, export | S2 | 🟡 written, Proposed (D130) |
| S4 | W1 extensions | Merge, bulk reassign, departments, roles, sharing | S2; security review | 🟡 written, Proposed (D131) |
| S5 | Integrations | Providers, connections, OAuth, webhook intake, API keys ([spec](../modules/integrations/specification.md), [mockups](../../design/mockups/settings-integrations.html)) | S1 | ✅ accepted (D119) |
| S6 | Files, notifications | Attachments with scanning, in-app notifications, SSE | S5; spike S-E | 🟡 written, Proposed (D132) |
| S7 | Conversations | Email first (D113), inboxes, matching, sending, templates | S5, S6, S2; provider verification | 🟡 written, Proposed (D133); provider verification notes still to write |
| S8 | Acquisition | **S8a-1** core and custom webhook ([spec](../modules/acquisition/specification.md)) ✅ D121. **S8a-2** Google, Meta, TikTok adapters, each after its verification note. **S8b** (after S7): forms, public API, scoring | S5; S2 for custom-field mapping | 🟡 S8a ✅ (Google D123, Meta D125, TikTok D127); S8b written, Proposed (D134) |
| S9 | Automation | Rules and routing | S8 | 🟡 written, Proposed (D135) |
| S10 | Sales operations | Catalog, quotes, targets | S6, S9; spike S-B | 🟡 written, Proposed (D136) |
| S11 | Consistency review | Final check; release plan | S1 to S10 | 🟡 written, Proposed (D137): [review](../planning/post-mvp-consistency-review.md) |

**Order (D117, lead capture first):** S1 → S5 → S8a → S2 → S3 → S4 → S6 → S7 → S8b → S9 → S10 → S11. Build follows the same order.

## 3. Build (after each specification is approved)

| Wave | Build | From | Status |
|---|---|---|---|
| Foundation | Platform pieces, M12-C01 to C07, each just before its first consumer ([roadmap](../implementation-plan.md#m12--post-mvp-foundation)) | S1 | ⬜ |
| W1 Data and organization (after lead capture) | Custom fields and views → import and export → merge and reassign → roles and sharing | S2, S3, S4 | ⬜ |
| W2 Communication | Integrations → files and notifications → email conversations → messaging → live chat | S5, S6, S7 | ⬜ |
| Lead capture (moved first, D117) | Integrations core → custom webhook → Google → mapping and assignment → reliability dashboard → Meta → TikTok | S5, S8a | ⬜ |
| W3 rest: forms, public API, scoring | S8b | ⬜ |
| W4 Automation and selling | Rules and routing → catalog and quotes → targets | S9, S10 | ⬜ |
| Release | Hardening, security review, release to real customers | S11 | ⬜ |

## 4. Start now (no specification needed)

| # | Task | Who | Status |
|---|---|---|---|
| P1 | Meta business app with Facebook Login for Business and Webhooks; App Review (`leads_retrieval`, `pages_manage_ads`, `pages_manage_metadata`, `pages_show_list`, `pages_read_engagement`, `ads_management`); Business Verification; privacy policy and data deletion instructions page ([note](../integrations/providers/meta-lead-ads.md), D125) | You | ⬜ |
| P2 | Google Cloud OAuth app (Gmail) and Google Ads developer access | You | ⬜ |
| P3 | Microsoft app registration (Outlook mail) | You | ⬜ |
| P5 | TikTok For Business account, developer registration, developer app with the lead scopes, approved by TikTok; redirect URL ([note](../integrations/providers/tiktok-lead-generation.md), D127) | You | ⬜ |
| P4 | Provider verification notes (official docs, links and dates) | Me, in S5, S7, S8 | ⬜ |

## 5. Your open decisions

| # | Question | Blocks |
|---|---|---|
| ~~Q1~~ | Lead capture before W1: **answered yes (D117)** | — |
| ~~Q2~~ | Captured lead's "pipeline and stage": status only, also create a deal, or lead pipelines? (plan Q2) **Answered (D121)** | — |
| ~~Q3~~ | Owner of a lead created by an integration (plan Q3) **Answered (D121)** | — |
| ~~Q4~~ | May two workspaces connect the same page or ad account? (plan Q4) **Answered (D119)** | — |
| Q5 | Release each wave as it finishes, or only after W4? (D104 item 4) | S11 |
| Q6 | Remaining architecture questions: segments, scanning, captcha, jurisdiction, import and merge rules, limits, CAP-042, automation catalogue, quote acceptance ([§13](../architecture/post-mvp-architecture.md#13-open-questions-for-the-owner)) | The session each names |
| Q7 | IMAP/SMTP, internal notes, size limits ([review §6](communication-design-review.md#6-open-questions-for-the-owner)) | S7 |

## Log

| Date | Change |
|---|---|
| 2026-12-20 | Plan created. D104, D105 accepted; key from the environment (D115). D113, D114 settle mailbox privacy, visibility, SSE, email first, no private inboxes, leads from unknown senders by member only |
| 2026-12-20 | S1 written: platform extensions specification (D116), in review |
| 2026-12-20 | S1 accepted and applied (D117): delegable list, numbers, milestone M12. Lead capture first; next S5 |
| 2026-12-20 | S5 written: integrations specification and mockups (D118), in review |
| 2026-12-20 | S5 accepted and applied (D119); roadmap M13. S8a started |
| 2026-12-20 | S8a-1 written: acquisition core and custom webhook (D120), in review |
| 2026-12-20 | S8a-1 accepted and applied (D121); roadmap M13-C05 to C07. S8a-2 started |
| 2026-12-20 | S8a-2 Google: verification note and adapter design (D122), in review |
| 2026-12-20 | S8a-2 Google accepted (D123). Meta: verification note and adapter design (D124), in review |
| 2026-12-20 | S8a-2 Meta accepted and applied (D125). TikTok started |
| 2026-12-20 | S8a-2 TikTok: verification note and adapter design (D126), in review |
| 2026-12-20 | S8a-2 TikTok accepted and applied (D127); S8a complete. S2 started |
| 2026-12-21 | Owner chose one batch (D128). S2, S3, S4, S6, S7, S8b, S9, S10 and S11 written as Proposed (D129 to D137), with mockups; one review pending |
