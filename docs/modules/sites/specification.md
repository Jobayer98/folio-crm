# MOD-SIT Sites: specification

Status: Proposed 2026-12-21 (D148, expansion batch D138). Not approved; nothing here may be built before it is.
Purpose: let a small business publish simple landing pages and funnels that turn visitors into leads, without a separate website tool.
Depends on: [Acquisition](../acquisition/specification.md) (forms), [Calendar](../calendar/specification.md) (booking), Platform B3, B6, [Billing](../billing/specification.md), decisions D138, D148.
Authoritative for (once accepted): `REQ-SIT-*`, `BR-SIT-*`, the block list, publishing, funnel statistics.

## In plain terms

A member builds a page from ready-made **blocks** (heading, text, image, feature list, form, booking, button, footer), picks the brand colour and logo, and publishes it to a Folio address. Pages can be chained into a **funnel** (landing → form → thank you), and Folio shows how many visitors reach each step. Form submissions become leads with the page as their source. Custom code is not allowed, so a page cannot attack its visitors.

## A. Overview

| | |
|---|---|
| Module | MOD-SIT, `apps/api/src/sites/`, public renderer in `apps/web` on a separate origin |
| Layer | Above Acquisition and Calendar. Below Assistant |
| Release | M32 (wave E3) |
| In scope | Sites, pages, fixed blocks, theme, preview, publish and unpublish, page versions, image assets, Folio sub-domain, custom domain with automatic TLS, funnels, privacy-friendly visit counting, SEO title and description |
| Out of scope | Custom HTML, CSS or scripts; third-party trackers; blog; shop and payments; A/B tests; multi-language; member-only areas |
| Owned data | `sites`, `site_pages`, `page_versions`, `site_assets`, `site_domains`, `funnels`, `page_visits_daily` |

## B. Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-SIT-001 | A member creates a site with a name, theme (colour, logo, one of three fonts) and pages built from the fixed block list | M32 |
| REQ-SIT-002 | Each page can be previewed; publishing makes a frozen version live; unpublish takes it offline; earlier versions can be restored | M32 |
| REQ-SIT-003 | Form blocks embed an Acquisition form and booking blocks a Calendar booking page; submissions become leads with the page and UTM values as source | M32 |
| REQ-SIT-004 | A site is served at `<site>.<pages-domain>` and optionally at a custom domain the Owner verifies by DNS | M32 |
| REQ-SIT-005 | A funnel orders up to 5 pages; Folio counts daily unique visitors per page and shows step-to-step conversion | M32 |
| REQ-SIT-006 | Images are uploaded as site assets, checked like files, and served publicly only while used on a published page | M32 |
| REQ-SIT-007 | The number of sites follows the plan; a locked workspace's pages show a neutral "unavailable" page | M32 |

## E. Rules

| ID | Rule |
|---|---|
| BR-SIT-001 | **Blocks** (closed list): `heading`, `text` (bold, italic, links, lists only), `image`, `features` (up to 6 items), `quote` (text and name typed by the member), `form`, `booking`, `button`, `columns` (2 or 3 of the above), `footer`. Stored as JSON, validated by schema, rendered by Folio's own templates. No HTML input anywhere |
| BR-SIT-002 | **Page**: slug unique per site; title 1–70; description ≤ 160; at most 40 blocks; at most 50 pages per site |
| BR-SIT-003 | **Publishing** renders the version to static HTML stored through B3 and served from a separate cookie-less origin with a strict Content Security Policy (no inline script; forms post to the Acquisition endpoint) |
| BR-SIT-004 | **Assets**: PNG, JPEG, WebP only, ≤ 5 MiB, content-type detected, malware scanned (Files rules), re-encoded to strip metadata |
| BR-SIT-005 | **Custom domain**: Owner adds a domain, Folio shows a CNAME and a TXT record; verified by DNS lookup; TLS issued automatically. Depends on hosting (D08), `[OPEN]` |
| BR-SIT-006 | **Visits**: counted server-side; a visitor is a daily hash of address, user agent and a daily salt that is discarded; no cookies, no raw addresses kept; only daily counts per page are stored |
| BR-SIT-007 | **Funnel**: 2–5 published pages of one site in order; conversion = unique visitors of step n+1 / step n per day; submissions are counted from Acquisition |
| BR-SIT-008 | **Limits**: `sites` entitlement; pages-domain name `[OPEN]` (D08) |
| BR-SIT-009 | **Permissions**: `sites.manage` (Owner, Admin, Manager); `sites.publish` (Owner, Admin); custom domains Owner |

Audited: `site.published`, `site.unpublished`, `site.domain-added`.

## F. Database design

All with `workspace_id`, composite keys and RLS (the public renderer reads published snapshots only, not tables).

| Table | Columns (main) |
|---|---|
| `sites` | `id`, `name`, `subdomain` unique global, `theme` jsonb, `version` |
| `site_pages` | `id`, `site_id`, `slug`, `title`, `description`, `draft_blocks` jsonb, `published_version_id` |
| `page_versions` | `id`, `page_id`, `number`, `blocks` jsonb, `blob_key`, `published_by`, `published_at` |
| `site_assets` | `id`, `site_id`, `blob_key`, `type`, `bytes`, `scan_status` |
| `site_domains` | `id`, `site_id`, `domain` unique global, `status` (`PENDING`, `VERIFIED`, `FAILED`), `verified_at` |
| `funnels` | `id`, `site_id`, `name`, `page_ids` |
| `page_visits_daily` | `page_id`, `day`, `unique_visitors`, `views` |

## G. API

| Operation ID | Method and path | Permission |
|---|---|---|
| `listSites`, `saveSite`, `listPages`, `savePage` | `/{workspaceId}/sites…` | `sites.manage` |
| `previewPage` | GET `…/pages/{id}/preview` | `sites.manage` |
| `publishPage`, `unpublishPage`, `restorePageVersion` | POST `…/pages/{id}/…` | `sites.publish` |
| `uploadSiteAsset` | POST `…/sites/{id}/assets` | `sites.manage` |
| `addSiteDomain`, `verifySiteDomain` | POST `…/sites/{id}/domains…` | Owner |
| `saveFunnel`, `getFunnelStats` | `…/sites/{id}/funnels…` | `sites.manage` |
| Public page | GET `https://<host>/<slug>` | Public, B6 |

## H. Cross-module contracts

| Used | Purpose |
|---|---|
| ACQ forms: `embedSpec(formId)`, capture with `source = page`, UTM | Lead capture |
| CAL `bookingEmbed(pageId)` | Booking block |
| FIL detection and scanner port; PLT B3, B6, jobs; entitlements port | Assets, serving, limits |

Events: none.

## I. Security

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-194 | T | A page runs script against visitors or Folio users | No HTML input; own templates; separate cookie-less origin; strict CSP | AC-SIT-001 | Low |
| TM-195 | S | Someone claims a domain they do not own | DNS TXT proof before serving | AC-SIT-008 | Low |
| TM-196 | I | Visit counting tracks people | Daily salted hash, discarded; counts only | AC-SIT-010 | Low |
| TM-197 | T | Phishing pages hosted on Folio | Publishing needs `sites.publish`; abuse report link in footer; operator takedown | AC-SIT-005 | Medium |

## J. UI

Mockups: [sites.html](../../../design/mockups/sites.html) (sites, pages, funnel statistics) and [site-editor.html](../../../design/mockups/site-editor.html) (block list, canvas, block settings, publish).

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-SIT-001 | Unit | Block schema validation, sanitizing text marks, rendering escapes |
| TC-SIT-002 | Integration | Publish, unpublish, restore, snapshots, CSP and headers, locked workspace |
| TC-SIT-003 | Integration | Forms and booking embeds, lead source and UTM, assets checks |
| TC-SIT-004 | Integration | Domains with fake DNS, visit counting, funnel numbers |
| TC-SIT-005 | Browser | Editor, preview, sites list, funnel stats; published page at 390 and 1440 px; keyboard |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-SIT-001 to AC-SIT-012.

## M. Plan

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M32-C01 | Sites, pages, blocks, theme, assets, editor | AC-SIT-001–003, 011 | M31 done |
| M32-C02 | Publishing, renderer origin, versions, form and booking embeds | AC-SIT-004–007, 012 | M32-C01; pages domain (D08) |
| M32-C03 | Custom domains with TLS | AC-SIT-008 | M32-C02; hosting decided |
| M32-C04 | Visits and funnels | AC-SIT-009–010 | M32-C02 |

## N. Readiness

**Proposed.** `[OPEN]`: pages domain and custom-domain TLS (hosting, D08). Block M32-C02 and C03.
