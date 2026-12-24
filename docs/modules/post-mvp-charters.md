# Post-MVP module charters

Status: Charters accepted 2026-12-04 (D37). Charter depth only (D15): **none of these modules is approved for implementation.** Each needs a full specification and a separate approval before work starts.
Purpose: fix each later module's boundary, owned data, dependencies and extension points now, so the MVP does not block them and no MVP module takes their responsibilities.
Depends on: [scope](../product/scope.md) (waves W1–W4, D24, D29), [module registry](../architecture/module-registry.md) (reserved codes), [domain model §10](../architecture/domain-model.md#10-post-mvp-extension-points), [communication lifecycle](../workflows/communication-lifecycle.md), [WF-04](../workflows/lead-lifecycle.md#wf-04--third-party-lead-ingestion-post-mvp-charter).
Authoritative for: charter boundaries of the reserved modules. Not for: requirements, schemas or contracts, which are written when a module is scheduled.

## In plain terms

These are short descriptions of the parts of Folio that come after the MVP: importing data, custom fields, email and messaging, lead capture from ads and websites, automation, billing, quotes, support and an operator console. Each says what the part is responsible for, what data it would own, what it depends on, and what the MVP already does to make room for it. They prevent later work from fighting the MVP's design. They do not commit to building anything.

Provider-specific features (Gmail, Outlook, Meta, Google, TikTok, WhatsApp, payment providers) are **not verified** here. Each is checked against official documentation, with links and dates recorded, before its module is specified.

## Charter template

Purpose · capabilities · wave · actors · candidate owned data · depends on · offers · events · MVP extension point · main risks · open questions.

## W1: data in, data out, organization

### MOD-DAT Data transfer

| | |
|---|---|
| Purpose | Bring records in from spreadsheets and take them out |
| Capabilities | CAP-030 CSV import (companies, contacts, leads) with column mapping, validation preview and duplicate handling; CAP-031 CSV export of filtered lists; CAP-032 workspace export (with erasure) |
| Actors | Owner, Admin; Managers for their scope (export) |
| Candidate owned data | Import and export jobs, uploaded and generated files (with MOD-FIL storage), row-level error reports |
| Depends on | Owners' public create commands (imports never write owner tables directly); Analytics query capability for exports; Platform jobs |
| Offers | Nothing to other modules |
| MVP extension point | Owners already validate through one create path each; the query compiler (Platform §11) already scopes exports |
| Main risks | CSV formula injection in exports; huge files; partial failures; duplicate floods; scope leaks in exports |
| Open questions | Maximum file size and row count; whether imports create owners other than the importer; merge during import (with CAP-034) |

### MOD-CFG Customization

| | |
|---|---|
| Purpose | Let workspaces add their own fields, views and tags without code |
| Capabilities | CAP-040 custom field definitions and values, dynamic forms; CAP-041 saved views; CAP-033 tags |
| Candidate owned data | Field definitions (workspace, entity, stable key, type, validation, options); values (typed, validated; storage model decided in the specification per the [metadata design sketch](../metadata-driven-design.md#deferred-extension-sketch-not-approved-for-implementation)); views (filter tree, columns, sort); tags and tag links |
| Depends on | Platform query compiler (custom descriptors), Tenancy, every record owner (to attach values) |
| MVP extension point | Field descriptors and the filter tree are already the contract; no MVP code assumes a fixed field list in the UI |
| Main risks | Query performance on custom values; type changes on populated fields; per-tenant schema sprawl; permissions on views |
| Open questions | Value storage (typed columns per entity versus validated JSON); limits per workspace; reporting on custom fields |

### Extensions inside MVP modules (W1)

| Extension | Home | Note |
|---|---|---|
| CAP-034 merge duplicates | MOD-CUS | Re-points every reference across modules through public commands; irreversible, audited |
| CAP-042 departments, custom roles, sharing | MOD-TEN | Changes the policy function only (D21); record ownership stays `owner_membership_id` |
| CAP-043 bulk reassignment | MOD-TEN orchestration with each owner's bulk command | Partial completion visible and resumable (W7) |
| CAP-101 lifecycle stages, segmentation | MOD-CUS | "Customer" has no stored status today, so nothing to migrate |

## W2: communication

### MOD-FIL Files

| | |
|---|---|
| Purpose | Store and serve attachments safely |
| Capabilities | CAP-035 |
| Candidate owned data | File metadata (workspace, owner record, size, type, scan status); objects in external storage |
| Depends on | Object storage (new infrastructure, decision needed), malware scanning, Tenancy |
| MVP extension point | Erasure purgers (Platform §10) already allow one more module |
| Main risks | Malware; content-type spoofing; public links; storage cost; erasure of stored objects |
| Open questions | Storage provider; size limits and quotas; scanning service |

### MOD-NTF Notifications

| | |
|---|---|
| Purpose | In-app notices for assignments and due items |
| Capabilities | CAP-036 |
| Candidate owned data | Notifications per membership, read state, preferences |
| Depends on | Domain events (first real consumers of candidate events such as `leads.lead-created`, `engagement.task-assigned`, D28) |
| MVP extension point | Event catalog already names the candidate events |
| Main risks | Notifying about records the recipient cannot see; noise |
| Open questions | Real-time delivery (polling versus push) on a single server |

### MOD-INT Integrations platform

| | |
|---|---|
| Purpose | One safe way to connect any external provider |
| Capabilities | CAP-050 provider registry, OAuth connections, encrypted credentials, token refresh, webhook intake with signature and replay checks, connection health; CAP-062 public API keys |
| Candidate owned data | Connections, encrypted tokens, webhook endpoints and secrets, delivery logs, API keys (hashed) |
| Depends on | Platform jobs and outbox, Tenancy, a key-management approach for token encryption (decision needed) |
| Offers | Adapter contract used by MOD-COM and MOD-ACQ; provider payloads never leave the adapter |
| MVP extension point | Outbox, jobs and failure records (Platform §7) already exist |
| Main risks | Token theft; SSRF; webhook forgery and replay; provider rate limits; revocation handling |
| Open questions | Key management; which providers first (D24 G8, D20) |

### MOD-COM Conversations

| | |
|---|---|
| Purpose | Real two-way email and messaging attached to records |
| Capabilities | CAP-051 email sync, CAP-052 shared inboxes and routing, CAP-053 templates and sending, CAP-054 messaging channels |
| Candidate owned data | Communication accounts, inboxes, conversations, messages, delivery states |
| Depends on | MOD-INT, MOD-FIL, Tenancy (teams for routing), Customers and Leads (matching) |
| MVP extension point | Messages are a new entity linked to records; activities stay the manual log ([communication lifecycle](../workflows/communication-lifecycle.md)) |
| Main risks | Personal mail leaking into a shared CRM; visibility rules for inboxes versus records; data volume; provider policies |
| Open questions | Listed in the communication lifecycle charter |

## W3: acquisition

### MOD-ACQ Acquisition

| | |
|---|---|
| Purpose | Turn website, webhook and advertising enquiries into leads |
| Capabilities | CAP-060 web forms, CAP-061 webhook and API ingestion with field mapping, CAP-063 ad-platform lead sync, CAP-064 sources and attribution, CAP-065 rule-based scoring (with MOD-LEA) |
| Candidate owned data | Forms, mappings, campaigns, ingestion logs keyed by provider lead ID |
| Depends on | MOD-INT, MOD-CFG (mapping to custom fields), Leads' public create command |
| MVP extension point | Leads already accept a source and are created through one public command ([WF-04](../workflows/lead-lifecycle.md#wf-04--third-party-lead-ingestion-post-mvp-charter)) |
| Main risks | Spam and bot submissions on public forms; duplicate floods; consent and data-use terms of ad platforms |
| Open questions | Configurable source lists replacing the fixed MVP list (BR-LEA-012); captcha approach |

## W4: automation and sales operations

### MOD-AUT Automation

| | |
|---|---|
| Purpose | Trigger-condition-action rules and assignment routing |
| Capabilities | CAP-070 assignment rules, CAP-071 workflow automation (replacing the fixed onboarding rule, D06) |
| Candidate owned data | Rules, versions, run history |
| Depends on | Domain events, owners' public commands, Platform jobs |
| MVP extension point | Versioned events and idempotent consumers exist; the onboarding handler shows the pattern |
| Main risks | Loops and runaway jobs; actions exceeding the rule author's permissions; hard-to-explain outcomes |
| Open questions | Under whose authority an automated action runs; limits per workspace |

### MOD-SOP Sales operations

| | |
|---|---|
| Purpose | Products, quotes, lightweight invoices, payments and targets |
| Capabilities | CAP-090 catalog, CAP-091 quotes, CAP-092 invoices, CAP-093 provider-hosted payments, CAP-094 targets |
| Candidate owned data | Products, price lists, quotes and lines, invoices, payment references (no card data), targets |
| Depends on | Sales, Customers, MOD-FIL (documents), MOD-INT (payment provider) |
| MVP extension point | Money is already exact decimal with one currency per workspace (D03) |
| Main risks | Country-specific invoice rules; tax; PCI scope (kept with the provider) |
| Open questions | Which countries' invoice requirements apply (jurisdiction) |

## Commercial and operational

### MOD-BIL Billing

| | |
|---|---|
| Purpose | Plans, subscriptions and entitlements |
| Capabilities | CAP-080 |
| Wave | Before W2 if Folio is sold commercially (D24 G5); depends on the business model question |
| Candidate owned data | Plans, subscriptions, entitlement snapshots, payment provider references |
| Depends on | Tenancy, MOD-INT (payment provider) |
| MVP extension point | Workspace is already the billing unit; roles are separate from entitlements |
| Main risks | Lock-out on payment failure; proration; tax |
| Open questions | Business model; trial and grace periods |

### MOD-SUP Support

| | |
|---|---|
| Purpose | Tickets for service after the sale |
| Capabilities | CAP-100 |
| Depends on | MOD-COM, Customers |
| Main risks | A customer-facing portal is a new trust boundary |
| Open questions | Portal or inbox-only; service levels |

### MOD-OPS Operator console

Specification accepted 2026-12-24 (D205): [Operator console](operator-console/specification.md).

| | |
|---|---|
| Purpose | Run the service: suspend workspaces, replay failed jobs, see aggregate health |
| Capabilities | CAP-037, CAP-038 (usage analytics, or in Analytics) |
| Candidate owned data | Operator accounts (separate from workspace users), operator actions log |
| Depends on | Tenancy, Audit, Platform |
| MVP extension point | Failed-job replay is a CLI today (TM-49); erasure runs through Platform (§10) |
| Main risks | The most privileged path in the system; must never read tenant records |
| Open questions | Operator authentication (separate identity, MFA); what operators may see |

## Advanced (catalogue only)

CAP-120 AI-assisted features, CAP-121 dedicated search, CAP-122 SSO and SCIM, CAP-123 retention and tamper-evident audit, CAP-124 multi-currency, CAP-125 data residency and high availability, CAP-126 advanced forecasting and approvals, CAP-127 feedback and surveys. Descriptions are in the [scope](../product/scope.md#advanced-catalogue-only).
