# MOD-AIA Assistant: specification

Status: Proposed 2026-12-21 (D147, expansion batch D138). Not approved; nothing here may be built before it is.
Purpose: save members time by summarizing records, drafting replies and suggesting next steps, and do routine actions only after the member confirms each one.
Depends on: owner modules' public reads and commands, [Billing](../billing/specification.md) (credits), Platform B4, B5, decisions D111, D138, D147.
Authoritative for (once accepted): `REQ-AIA-*`, `BR-AIA-*`, the action list, data sent to the model provider.

## In plain terms

On a lead, contact, deal, conversation or ticket, a member can ask the assistant to **summarize** what happened, **draft a reply**, or **suggest next steps**. The assistant may also propose actions, like "create a follow-up task for Friday". Nothing happens until the member presses **Confirm** on each action. The assistant sees only what that member can see. It is off until the Owner turns it on, and the provider does not keep or train on the data.

## A. Overview

| | |
|---|---|
| Module | MOD-AIA, `apps/api/src/assistant/` |
| Layer | Top: above every module it reads. Nothing depends on it |
| Release | M31 (wave E3) |
| In scope | Workspace opt-in; record and conversation summaries; reply drafts; next-step suggestions; proposed actions from a closed list, each confirmed; usage metering; request log without content |
| Out of scope | Autonomous actions without confirmation; actions outside the list; free chat over the whole workspace; training or fine-tuning; voice; AI lead scoring (rule scoring stays) |
| Owned data | `assistant_settings`, `assistant_requests` |

## B. Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-AIA-001 | The Owner turns the assistant on or off for the workspace; it is off by default; turning it off stops every request at once | M31 |
| REQ-AIA-002 | A member asks for a summary of a lead, contact, company, deal, conversation or ticket they can see | M31 |
| REQ-AIA-003 | A member asks for a reply draft in a conversation; the draft goes into the composer and is never sent by the assistant | M31 |
| REQ-AIA-004 | A member asks for next steps on a record; the assistant returns suggestions, each optionally with a proposed action | M31 |
| REQ-AIA-005 | A proposed action runs only when the member confirms it, as that member, through the owning module's normal command and permission checks, and is audited as done through the assistant | M31 |
| REQ-AIA-006 | Each request consumes AI credits from the plan; at the limit requests are refused with a clear message | M31 |
| REQ-AIA-007 | Owners and Admins see usage by member and month; request content is not stored | M31 |

## E. Rules

| ID | Rule |
|---|---|
| BR-AIA-001 | **Context**: built by calling owner modules' public reads with the member's own principal, so the assistant never sees more than the member. Limited to the record, its last 50 timeline items and its last 20 messages, at most 40,000 characters |
| BR-AIA-002 | **Actions** (closed list): `create-task`, `log-activity`, `update-field` (one standard or custom field), `add-tag`, `schedule-meeting`, `move-deal-stage`. Each arrives as structured data, is validated like user input, shown to the member as a card, and runs only on Confirm. Sending messages is never an action |
| BR-AIA-003 | **Untrusted content**: email, WhatsApp and form text is passed as quoted data. The model's output cannot call tools, fetch URLs or reach other records; a proposed action can target only the record in view |
| BR-AIA-004 | **Provider**: through a `LanguageModel` port. Recommended: Anthropic Claude API (`claude-sonnet-5-5` for drafts and summaries). Key in the vault (B5); calls through safe HTTP (B4); no transaction held during the call. Data processing terms and zero data retention `[OPEN]` before release |
| BR-AIA-005 | **Credits**: one request costs credits by size (proposed 1 per 1,000 input+output tokens, rounded up); consumed through the entitlements port before the call, refunded on provider failure |
| BR-AIA-006 | **Log**: `assistant_requests` keeps kind, record type, member, tokens, credits, outcome, time. No prompt or output text is stored. Kept 90 days (proposed) |
| BR-AIA-007 | **Rate**: 30 requests per member per 10 minutes (proposed); 429 above it |
| BR-AIA-008 | **Labels**: every summary and draft is marked "Written by the assistant, check before use" |
| BR-AIA-009 | **Permissions**: `assistant.use` (all roles, when on); `assistant.manage` (Owner) |

Audited: `assistant.enabled`, `assistant.disabled`; each confirmed action is audited by its owner module with `via: assistant`.

## F. Database design

| Table | Columns (main) |
|---|---|
| `assistant_settings` | `workspace_id`, `enabled`, `enabled_by`, `enabled_at` |
| `assistant_requests` | `workspace_id`, `membership_id`, `kind`, `record_type`, `input_tokens`, `output_tokens`, `credits`, `outcome`, `created_at` |

## G. API

| Operation ID | Method and path | Permission |
|---|---|---|
| `getAssistantSettings`, `setAssistantEnabled` | GET, PUT `/{workspaceId}/assistant/settings` | `assistant.manage` (GET: all) |
| `summarizeRecord` | POST `/{workspaceId}/assistant/summary` `{recordType, recordId}` | `assistant.use` |
| `draftReply` | POST `/{workspaceId}/assistant/draft` `{conversationId, instruction?}` | `assistant.use` |
| `suggestNextSteps` | POST `/{workspaceId}/assistant/next-steps` `{recordType, recordId}` | `assistant.use` |
| `confirmAssistantAction` | POST `/{workspaceId}/assistant/actions` `{action, Idempotency-Key}` | `assistant.use` and the action's own permission |
| `getAssistantUsage` | GET `/{workspaceId}/assistant/usage` | `assistant.manage`, Admin read |

Errors: 403 `ASSISTANT_OFF`, 402 `LIMIT_REACHED`, 429, 503 `ASSISTANT_UNAVAILABLE`.

## H. Cross-module contracts

| Used | Purpose |
|---|---|
| Public reads of LEA, CUS, SAL, ENG, COM, SUP, CAL | Context with the member's principal |
| Public commands of ENG (task, activity), LEA/CUS/SAL (field, stage), CFG (tag), CAL (meeting) | Confirmed actions |
| Entitlements port; PLT B4, B5 | Credits, provider calls, key |

Events: none.

## I. Security

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-189 | E | Prompt injection in an email makes the assistant act | Closed action list; actions only on the record in view; member confirms each; no tool or URL access | AC-AIA-007 | Medium: a misleading draft is still possible |
| TM-190 | I | Assistant reveals records the member cannot see | Context from public reads with the member's principal | AC-AIA-003 | Low |
| TM-191 | I | Customer data kept or used for training by the provider | Zero-retention terms required before release; no content stored in Folio | AC-AIA-010 | Medium until terms are signed |
| TM-192 | E | A confirmed action exceeds the member's rights | Executed through the owner's command with its normal checks | AC-AIA-006 | Low |
| TM-193 | D | One member burns the workspace's credits | Per-member rate limit; usage view | AC-AIA-009 | Low |

## J. UI

Mockup: [deal-assistant.html](../../../design/mockups/deal-assistant.html) (assistant panel on a deal: summary, next steps with action cards, confirm). Settings → General gets "Assistant" for the Owner.

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-AIA-001 | Unit | Context building and limits; action schema validation |
| TC-AIA-002 | Integration | Opt-in, permissions, visibility of context, with a fake model |
| TC-AIA-003 | Integration | Action confirmation through owner commands, idempotency, audit `via` |
| TC-AIA-004 | Integration | Injection fixtures: hostile messages cannot cause actions on other records or any unconfirmed effect |
| TC-AIA-005 | Integration and browser | Credits, rate limit, provider failure and refund; panel states at 390 and 1440 px |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-AIA-001 to AC-AIA-012.

## M. Plan

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M31-C01 | Model port and adapter, opt-in, credits, rate limit, request log | AC-AIA-001, 008–011 | M30 done; provider terms signed |
| M31-C02 | Summaries and reply drafts | AC-AIA-002–004 | M31-C01 |
| M31-C03 | Next steps and confirmed actions; panel | AC-AIA-005–007, 012 | M31-C02 |

## N. Readiness

**Proposed.** `[OPEN]`: model provider and its data terms (zero retention, region); credit price per plan. Block M31-C01.
