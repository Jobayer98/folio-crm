# Lead lifecycle workflows

Status: Accepted 2026-12-04 (design program Phase 3, D29). Items marked open are settled in the module specifications.
Purpose: end-to-end behaviour from a new enquiry to a converted customer.
Depends on: [workflows index](README.md), [domain model](../architecture/domain-model.md) (lead lifecycle, BR-LEA-*, BR-CUS-*), [module registry](../architecture/module-registry.md) rows 3, 5–8, [requirements](../requirements.md) R04–R06, [API contracts](../api-contracts.md#lead-conversion-m05).
Authoritative for: WF-03, WF-04 (charter), WF-05, WF-06, WF-09, WF-10, WF-11.

## In plain terms

A lead is captured by hand, gets an owner, and is worked through New → Contacted → Qualified, or disqualified with a reason. Folio points out possible duplicates but never merges anything. A qualified lead is converted in one step into a contact, optionally a company and optionally a deal; if anything fails, nothing changes. The lead stays as history.

---

## WF-03 · Manual lead creation

| | |
|---|---|
| Brief workflow | 3 |
| Release | MVP (M04) |
| Actors | Any Active member (P-01–P-04) |
| Trigger | "New lead" form submitted |
| Preconditions | Active membership |
| Modules | LEA, TEN (owner check), CUS and LEA (duplicate hints, WF-05), AUD |
| Authorization | Reps create leads they own. Managers create leads owned by themselves or a member in their scope. Owner and Admin choose any Active member or leave the lead unassigned |
| Transactions | Lead + audit |
| Events | None (D28) |
| Audit | `lead.created` with safe fields |
| Retry | No idempotency key in the MVP; the form disables submit while pending. A double submit can create two leads, which duplicate hints then surface |

**Happy path.** The member enters the last name and an email or a phone number (required fields in BR-LEA-010, D62), optionally the first name, company name (none for B2C leads) and lead source. The owner defaults to the creator. Duplicate hints appear as the member types (WF-05). On save, the lead is New, and the member lands on its detail page.

**Alternatives and failures**

| Case | Behaviour |
|---|---|
| Rep sets another owner | 403 (owner field not shown to Reps) |
| Owner is Deactivated or outside the actor's scope | 400 (BR-TEN-011) |
| Invalid email, phone or lengths | 400 with field errors ([validation](../validation-standards.md)) |

**Acceptance criteria**

- **WF-03.AC1** Given a Rep, when they create a lead, then it is New, owned by them, and audited.
- **WF-03.AC2** Given a Rep, when they submit another member as owner, then the request fails and no lead exists.
- **WF-03.AC3** Given an Admin, when they create an unassigned lead, then only Owners and Admins can see it.

---

## WF-04 · Third-party lead ingestion (Post-MVP charter)

Release: Post-MVP W3 (CAP-060–CAP-063). Charter depth only (D15).

Every external source (web form, webhook, ad platform) creates leads through the same Leads public command as the UI, with a system actor and the source recorded. Provider payloads are mapped to Folio fields in the Acquisition module; provider models never enter Leads. Ingestion is idempotent on the provider's lead ID, checks duplicates like WF-05, and applies assignment rules (CAP-070) or leaves the lead unassigned. Signature verification, replay windows and per-workspace credentials belong to Integrations (CAP-050). Provider capabilities are verified against official documentation before the charter becomes a specification.

---

## WF-05 · Duplicate detection (leads and contacts)

| | |
|---|---|
| Brief workflow | 5 |
| Release | MVP (M04-C04) |
| Actors | Member creating or editing a lead or contact |
| Modules | CUS (contact matches), LEA (lead matches) |
| Authorization | Only records the member can see are suggested (BR-TEN-010) |
| Transactions | Read only |

**Behaviour (W8).** While a lead or contact is created or edited, Folio shows possible matches on normalized email or E.164 phone among visible leads and visible contacts. Suggestions never block saving, except the rule that two active contacts cannot share an email (BR-CUS-001). Nothing is ever merged (BR-CUS-003; merge is CAP-034).

**Accepted disclosure (W8).** Because contact emails are unique across the whole workspace (D03), creating a contact with an email held by a contact the member cannot see is rejected. The error says only that the address is already used in this workspace, with no name, owner or link, and suggests asking an Owner or Admin. This reveals that the address exists, nothing more. The same applies during conversion (WF-10).

**Acceptance criteria**

- **WF-05.AC1** Given a visible contact with `sam@example.test`, when a member types that email on a new lead, then the contact is suggested.
- **WF-05.AC2** Given a contact with that email that the member cannot see, when they type it on a new lead, then no suggestion and no count appears.
- **WF-05.AC3** Given that invisible contact, when the member creates a contact with the same email, then the request fails with a conflict whose body contains no data about the existing contact.

---

## WF-06 · Lead assignment

| | |
|---|---|
| Brief workflow | 6 |
| Release | MVP (M04) manual; rules Post-MVP W4 (CAP-070) |
| Actors | Manager (within scope), Owner, Admin |
| Authorization | Reps cannot reassign. Managers reassign leads in their scope to members in their scope. Nobody, including Owners and Admins, may assign an unassigned lead to themselves (requirements; corrected 2026-12-04) |
| Transactions | Lead owner + audit |
| Audit | `lead.reassigned` with old and new owner |

**Behaviour.** The actor chooses a new Active owner. The lead keeps its status and history. No notification is sent in the MVP; the new owner sees it in their list (in-app notifications are CAP-036).

**Acceptance criteria**

- **WF-06.AC1** Given a Manager, when they reassign a lead in scope to a member outside scope, then the request fails.
- **WF-06.AC2** Given a Rep, when they try to reassign their own lead, then the request fails.
- **WF-06.AC3** Given an unassigned lead, when a Manager assigns it to themselves, then the request fails, because they cannot see it in the first place (404).

---

## WF-09 · Lead qualification

| | |
|---|---|
| Brief workflow | 9 |
| Release | MVP (M04) |
| Actors | Anyone who may edit the lead |
| Transactions | Lead status + audit, with an optimistic version check |
| Audit | `lead.status-changed`, `lead.disqualified` with reason |

**Behaviour.** Status moves follow the [lead lifecycle](../architecture/domain-model.md#3-lifecycles). Disqualifying requires a reason. Converted and Disqualified leads are read-only except archiving by an authorized member.

**Open for the Leads specification:** whether New may move straight to Qualified, whether Contacted may return to New, the disqualification reason format (free text or list) and the lead source values.

**Acceptance criteria**

- **WF-09.AC1** Given a Contacted lead, when it is disqualified without a reason, then the request fails.
- **WF-09.AC2** Given a Disqualified lead, when anyone tries to change its status or fields, then the request fails.
- **WF-09.AC3** Given two members editing the same lead, when the second saves a stale version, then it gets 409 and nothing is overwritten.

---

## WF-10 · Lead conversion

| | |
|---|---|
| Brief workflow | 10 |
| Release | MVP (M05-C03) |
| Actors | Anyone who may edit the lead |
| Preconditions | Lead is Qualified |
| Modules | LEA (orchestrates), CUS, SAL, TEN (scope, owner check, currency lock), AUD, PLT (idempotency, unit of work) |
| Authorization | Edit right on the lead. Reusing a contact or company requires that the actor can see it. The produced records are owned by the lead's owner (W9), who must be Active |
| Transactions | One unit of work across LEA, CUS and SAL (BR-LEA-003, registry rows 6, 7, 9) |
| Events | None (D28). Audit covers it |
| Audit | `lead.converted`, plus `contact.created`, `company.created`, `deal.created` as applicable, in the same transaction |
| Retry | `Idempotency-Key` required. Same actor, key and body returns the stored result. Same key, different body returns 409 |

```mermaid
sequenceDiagram
  actor Member
  participant LEA as Leads
  participant PLT as Platform
  participant CUS as Customers
  participant SAL as Sales
  participant TEN as Tenancy
  Member->>LEA: convert(leadId, body, Idempotency-Key)
  LEA->>PLT: begin unit of work, set tenant context
  LEA->>PLT: look up (actor, key)
  alt key seen with same fingerprint
    PLT-->>Member: stored result (after re-checking access)
  else new key
    LEA->>LEA: lock lead, check Qualified and edit right
    LEA->>CUS: create or reuse contact, optional company (scope checked)
    LEA->>SAL: optional deal in an Open stage, first history entry
    SAL->>TEN: lock currency if this is the first deal
    LEA->>LEA: mark lead Converted with produced IDs
    LEA->>PLT: write audit entries and idempotency result
    PLT->>PLT: commit (or roll back everything)
    LEA-->>Member: 200 {leadId, contactId, companyId, dealId}
  end
```

**Field mapping (W9, proposed).** When the contact or company is created, these values are copied from the lead and can be edited in the dialog first. A reused record is never changed (BR-LEA-004).

| Lead field | Created record field |
|---|---|
| First name, last name, email, phone | Contact first name, last name, email, phone |
| Company name | Company name (only when the company mode is "create") |
| Lead owner | Owner of every created record |
| Lead source | Stays on the lead only |

The deal's title, amount, pipeline and stage are entered in the dialog; the stage must be Open-category.

**Alternatives and failures**

| Case | Behaviour | User sees |
|---|---|---|
| Lead not Qualified, or already Converted with a different request | 409 | Explanation; dialog closes |
| Concurrent conversions of one lead | Lead row lock: one wins; the other sees Converted and gets 409, or the stored result if it used the same key | One set of records |
| Contact email used by an existing active contact | 409 (WF-05 disclosure rule) | "Reuse the existing contact" if visible; otherwise the generic message |
| Reused contact or company not visible | 404 | Same as missing |
| Stage not Open or not in the pipeline | 400 | Field error |
| Any failure after some inserts | Full rollback, including audit and idempotency | Error; lead still Qualified |
| Lead owner Deactivated | 400 | "Reassign the lead first" |
| Lead archived (BR-LEA-021, D65) | 409 `LEAD_ARCHIVED`; nothing changes | "Restore the lead to convert it"; dialog closes |

**Acceptance criteria**

- **WF-10.AC1** Given a Qualified lead, when it is converted with "create contact, create company, create deal", then one contact, one company, one deal with one history entry exist, the lead is Converted and points to all three, and audit entries exist, all with the lead owner as record owner.
- **WF-10.AC2** Given a failure injected after the contact insert, when conversion runs, then no new contact, company, deal, audit or idempotency row exists and the lead is still Qualified.
- **WF-10.AC3** Given two conversions of the same lead on separate connections with different keys, when both run, then exactly one succeeds.
- **WF-10.AC4** Given a completed conversion, when the same key and body are sent again, then the same IDs are returned and nothing new is created.
- **WF-10.AC5** Given "reuse contact" with a contact whose fields differ from the lead, when conversion succeeds, then the contact's fields are unchanged.
- **WF-10.AC6** Given the workspace's first deal is created by conversion, when it commits, then the workspace currency is locked.

---

## WF-11 · Contact and company association

| | |
|---|---|
| Brief workflow | 11 |
| Release | MVP (M04) |
| Actors | Anyone who may edit the contact |
| Authorization | Edit right on the contact and visibility of the target company |
| Transactions | Contact + audit |

**Behaviour.** A contact links to at most one company in the same workspace, set, changed or cleared on the contact (BR-CUS-002). A company page lists its contacts, filtered by visibility. Proposed defaults for the Customers specification: archiving a company leaves its contacts linked and shows the company as archived; new links to an archived company are refused.

**Acceptance criteria**

- **WF-11.AC1** Given a contact and a company in another workspace, when the contact is linked to it, then the request fails with 404.
- **WF-11.AC2** Given a company with contacts the member cannot see, when they open the company, then those contacts are neither listed nor counted.
