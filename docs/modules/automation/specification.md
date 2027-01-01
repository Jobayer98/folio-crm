# MOD-AUT Automation and routing: specification

Status: Proposed 2026-12-21 (D135, session S9, written under D128). Accepted 2026-12-21 (D150). Accepting it also accepts D111 (automation authority and runaway control). Built in M20 (D186 to D189).
Purpose: take repetitive follow-up work off people (create the task, tag the record, tell the right person, give the lead to the right rep) with rules a non-technical Owner can read, that can never run code, act beyond what their author allowed, or run away.
Depends on: [post-MVP architecture §9.1](../../architecture/post-mvp-architecture.md#91-mod-aut-automation-and-routing-cap-070-071), [Platform §12, §13, §19](../platform/specification.md#12-principal-kinds-b1-req-plt-020), [event catalog](../../architecture/event-catalog.md), [Customization](../customization/specification.md), [Notifications](../notifications/specification.md), [Leads](../leads/specification.md), [Acquisition](../acquisition/specification.md), decisions D105, D108, D111, D117, D128.
Authoritative for (once accepted): `REQ-AUT-*`, `BR-AUT-*`, the trigger and action catalogues, runaway limits, MOD-AUT tables and operations, lead routing. Not for: the commands actions call (their owners), the condition grammar (Platform §11).

## In plain terms

A **rule** says: *when* something happens (a lead arrives, a deal moves to Proposal, three days before a deal's close date), *if* the record matches some conditions (same filters as the lists), *then* do these steps (create a task, add a tag, set a field, add a note, notify someone, assign an owner). Each rule is tried on one record first ("dry run") to see exactly what it would do. Every run is listed with what it did, step by step.

A rule acts with the permissions its author gave it, never more, and pauses if its author leaves or loses their role. Rules cannot move deals between stages or email customers in this first release. Chains of rules are stopped after three steps, and a rule that fires too often pauses itself and tells the Admins.

**Lead routing** decides who gets a new lead from a form, an ad or the API: ordered rules, each with conditions and a way to choose (a fixed person, in turn, or whoever has the fewest open leads), and a fallback. The lead is created already assigned.

## A. Overview

| | |
|---|---|
| Module | MOD-AUT, `apps/api/src/automation/` with `actions/` and `triggers/` registries, schema `packages/database/src/schema/automation.ts` |
| Layer | Top (architecture §5). Depends on NTF, COM, ACQ, LEA, SAL, CUS, ENG, CFG, TEN, AUD, PLT through their public interfaces and events |
| Release | Milestone M20 (W4) |
| In scope | Rules with immutable versions; the closed trigger catalogue (domain events and schedules); conditions as filter trees through B8; the closed action catalogue; runs as process managers with step history; authority ceilings; runaway control; dry run; lead routing through Leads' `assignment-policy` port; erasure |
| Out of scope | Moving deal stages and sending customer email by rule (BR-AUT-009); webhooks to outside URLs; branching, waits and loops inside a rule; conversation routing rules (the COM port exists, its strategies are later); AI suggestions |
| Owned data | `automation_rules`, `automation_rule_versions`, `automation_runs`, `automation_run_steps`, `automation_schedule_marks`, `routing_settings`, `routing_rules`, `routing_states` |

## B. Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-AUT-001 | Owners and Admins create rules with a trigger, a condition and up to 10 action steps from closed catalogues; each save is an immutable version; rules are drafted, activated, paused and disabled | M20 |
| REQ-AUT-002 | Event triggers start a run for each matching active rule once per event; schedule triggers select matching records in batches once per period | M20 |
| REQ-AUT-003 | Conditions are filter trees evaluated against the record's current state through the shared condition engine; an invalid condition pauses the rule and says why | M20 |
| REQ-AUT-004 | Steps run in order, each idempotent in its own unit of work through the owner's public command as an `AUTOMATION` principal; a failed step stops the run visibly, with no automatic undo | M20 |
| REQ-AUT-005 | A rule's ceiling is set by its Owner or Admin author within their permissions and the delegable list; actions beyond it are refused at run time; the rule pauses if its author is deactivated or loses the role | M20 |
| REQ-AUT-006 | Runaway control: depth limit on chains, a cooldown per rule and record, a workspace budget per hour, and automatic pause of a rule that exceeds its share, with a notification to Admins | M20 |
| REQ-AUT-007 | A dry run evaluates a rule version on a chosen record and lists the steps it would take, with no effect | M20 |
| REQ-AUT-008 | Run history shows each run's trigger, record, outcome and steps to members with `automation.read`; every effect is audited with the rule and run | M20 |
| REQ-AUT-009 | Owners and Admins define ordered lead routing rules with a condition, a strategy (fixed member, round robin, fewest open leads), eligible members or a team, and a fallback; capture sources, forms and API-created leads that ask for routing are created already assigned | M20 |
| REQ-AUT-010 | Erasure removes rules, versions, runs and routing state | M20 |

## C. Stories

| ID | Story | REQs |
|---|---|---|
| US-AUT-001 | As an Owner, I want a call task created for the owner of every new website lead, so that nobody forgets to call back | 001, 002, 004 |
| US-AUT-002 | As an Admin, I want to see what a rule would do to a real lead before turning it on, so that I trust it | 007 |
| US-AUT-003 | As a Manager, I want new leads shared out in turn among my reps, so that the work is fair and fast | 009 |
| US-AUT-004 | As an Owner, I want a rule that loops or misfires to stop itself and tell me, so that it can't flood the CRM | 006 |
| US-AUT-005 | As a rep, I want to see which rule changed my record, so that I understand what happened | 008 |

## E. Rules

| ID | Rule |
|---|---|
| BR-AUT-001 | **Rules and versions.** Name 1–80; status `DRAFT → ACTIVE ↔ PAUSED`, any `→ DISABLED` (kept for history, can be re-drafted by copying). Each save creates an immutable `automation_rule_versions` row (trigger, condition, steps); the rule points to its current version; runs started on an older version finish on it. At most **200 rules per workspace** (D135, architecture §13 question 9) |
| BR-AUT-002 | **Event triggers** (closed): `lead.created`, `lead.assigned`, `lead.status-changed` (optional from/to), `lead.converted`, `lead.captured` (optional source), `contact.created`, `company.created`, `deal.created`, `deal.assigned`, `deal.stage-changed` (optional pipeline, from/to stage), `deal.won`, `deal.lost`, `task.completed`, `conversation.message-received` (optional inbox, matched only), `meeting.booked` (a visitor booked one). Each maps to one promoted event with AUT as a named consumer (§H) . For `task.completed`, `conversation.message-received` and `meeting.booked` the rule names the `record` type it acts on: the task's or meeting's record, or the conversation's first linked record of that type. Imports and bulk reassignments start no rules; a conversion is `lead.converted`, not a status change (D186) |
| BR-AUT-003 | **Schedule triggers** (closed): `daily` at a time in the workspace time zone; `relative-date`: N days (0–365) before or after a date field of leads, deals or contacts (built-in `expectedCloseDate`, task due date through tasks, or a custom `DATE` field), checked daily. Records are selected through `conditions.select` in pages of 500; `(rule version, record, period)` is marked so a record runs once per period, and a rule saved again skips the records it already took that day (D202). Both name a `record` type and a `time`. The day is the workspace's own. `taskDue` means an open task on the record is due that day. A time already past when the rule is activated or saved counts from the next day; days missed while no worker ran are made up once, for the latest one (D187) |
| BR-AUT-004 | **Conditions.** A filter tree on the trigger entity's descriptors (Platform §11), at most 16 KiB, evaluated with `conditions.matches` on current state when the run starts (the consumer re-reads state, as the event catalog requires). If it no longer validates, the run is `SKIPPED_INVALID`, the rule pauses with `CONDITION_INVALID` and its author and Admins are notified |
| BR-AUT-005 | **Actions** (closed, D135; Strategy registry, each declaring parameter schema, needed permission, owner command and idempotency key `run:step`): `create-task` (title, due in N days, assignee: record owner, rule author or a named member, priority); `assign-owner` (leads only, to a named member or by routing; assigning contacts, companies and deals is not delegable, D117); `add-tag`, `remove-tag`; `set-field` (custom fields of the record and the lifecycle stage only); `add-note` (note activity with fixed text and allowed merge fields); `notify` (members or the record owner, short fixed text, via NTF). At most 10 steps per rule |
| BR-AUT-006 | **Execution.** A run is `QUEUED → RUNNING → SUCCEEDED`, `FAILED` (a step failed; later steps not run), `SKIPPED` (condition false), `SKIPPED_INVALID`, `REFUSED` (runaway or authority). Each step runs in its own unit of work and records `SUCCEEDED`, `FAILED` (code), or `NO_CHANGE`; a retried run skips steps already recorded. No compensation of earlier steps (stated in the UI) . Tries: 5, then `GAVE_UP`; 3 on a version conflict. A run in progress finishes when its rule is paused and stops with `RULE_DISABLED` when it is disabled (D186) |
| BR-AUT-007 | **Authority** (D111). Only Owners and Admins author rules. The ceiling is chosen at authoring from the delegable list (D117) ∩ the author's permissions, and fixed per version; visibility is workspace-wide only if the author has it. A step needing a permission outside the ceiling fails with `NOT_PERMITTED`. When the author is deactivated or no longer Owner or Admin, the rule pauses with `AUTHOR_INACTIVE` until another Owner or Admin takes it over (re-saves it as author) . The ceiling must include reading the record; it is checked against the author's rights at each step (D186) |
| BR-AUT-008 | **Runaway control** (D135). Events carry `causationDepth` and `originRunId`; a run whose event has depth ≥ 3 is `REFUSED` (`DEPTH_LIMIT`). Cooldown: one run per rule and record per 60 seconds; extra triggers in the window are `REFUSED` (`COOLDOWN`). Budget: 1,000 runs per workspace per hour; a rule using more than 300 in an hour pauses with `RATE_EXCEEDED`. Over the workspace budget: `REFUSED` (`BUDGET_EXCEEDED`). The numbers are settings of the worker (`AUTOMATION_*`, D186); with billing on, the plan sets the workspace budget (`automation_runs_hour`) and the number of active rules (`automation_rules`, D191). They are `[OPEN]` until the owner confirms them (D135). Only runs that events start count towards the cooldown, the budget and the rule's share: a schedule takes each record once a day (D187, `[OPEN]` for the owner) |
| BR-AUT-009 | **Not in the first release** (D135, architecture §13 question 11): actions that move deal stages, win or lose deals, convert or disqualify leads, send customer email or messages, call outside URLs, delete or archive records |
| BR-AUT-010 | **Dry run** on a record the caller can see: takes the rule's content, saved or not, does its steps in a transaction that is always undone, and returns `{matches, recordName, steps: [{index, action, outcome, code, people, dueAt, subject, text}]}` with outcome `WOULD_DO`, `NO_CHANGE`, `WOULD_FAIL` or `NOT_REACHED`. The steps are tried also when the record does not match; the day of a schedule is not checked. Nothing is written; 20 per member per minute (D188) |
| BR-AUT-011 | **Run history** is kept 90 days after a run finishes (`AUTOMATION_RUN_DAYS`, 30 to 3,650, D188; with billing on, the plan's `automation_history_days`; `[OPEN]` until the owner confirms it), then purged daily with its steps; audit entries of effects stay with the audit log's own retention |
| BR-AUT-012 | **Routing rules.** Ordered list (at most 50) per workspace; each: name, condition on lead descriptors, strategy `FIXED` (one member), `ROUND_ROBIN` or `FEWEST_OPEN` (open = `NEW`, `CONTACTED`, `QUALIFIED`), eligible members (explicit list of at most 100, or a team's active members), and an optional per-rule fallback member. The first matching rule with an available member assigns; else that rule's fallback, else the next rule, else the workspace fallback (a member or unassigned). Available = active and allowed to change leads. Equal counts in `FEWEST_OPEN` take turns. A condition that no longer works matches no lead and is shown. Authored by Owners and Admins; a save refuses to add members who are not available (D189) |
| BR-AUT-013 | **Routing at creation.** Leads defines the B2 `assignment-policy` port; AUT registers it. When a lead is created by a capture source or form whose owner setting is "Routing rules", or by the public API with `owner: "route"`, Leads calls the policy inside its own unit of work and assigns the result itself. Round-robin state is a row locked `FOR UPDATE` during the choice, so two concurrent leads never get the same turn. An integration or API key needs `leads.assign`. The submission records `owner_applied = ROUTED` with the routing rule ID (null when the workspace fallback was used), or `UNASSIGNED` when routing finds nobody |
| BR-AUT-014 | **Permissions** (Tenancy catalogue, not delegable): `automation.manage` (Owner, Admin), `automation.read` (Owner, Admin, Manager), `routing.manage` (Owner, Admin) |

Audited actions: `automation-rule.created`, `.saved` (version), `.activated`, `.paused` (with reason), `.disabled`, `.author-changed`, `routing-rule.*`. Effects are audited by their owner modules with actor kind `AUTOMATION`, actor ID the rule, and the run ID in the entry's metadata (D111).

## F. Database design

All tables: `workspace_id`, composite tenant keys, RLS, migrations that only add.

| Table | Key columns and rules |
|---|---|
| `automation_rules` | `id`, `name`, `status`, `pause_reason`, `current_version`, `author_membership_id`, `created_at`, `updated_at`, `version` |
| `automation_rule_versions` | PK `(workspace_id, rule_id, version)`, `trigger` (jsonb, closed schema), `condition` (jsonb ≤ 16 KiB), `steps` (jsonb ≤ 32 KiB), `ceiling` (text[]), `visibility_all` (boolean), `created_by_membership_id`, `created_at`. Never updated |
| `automation_runs` | `id`, `rule_id`, `rule_version`, `trigger_kind`, `event_id` (nullable), `schedule_period` (nullable), `entity`, `record_id`, `status`, `refusal_code`, `depth`, `origin_run_id`, `created_at`, `finished_at`. Unique `(workspace_id, rule_id, rule_version, event_id)` where `event_id` is set; unique `(workspace_id, rule_id, rule_version, record_id, schedule_period)` where it is set. Index `(workspace_id, rule_id, created_at desc)` |
| `automation_run_steps` | PK `(workspace_id, run_id, step_index)`, `action`, `status`, `code`, `target_id`, `at` |
| `automation_schedule_marks` | PK `(workspace_id, rule_id)`, `rule_version`, `next_at`, `period` and `cursor` while a day is being read. Only for active rules on a schedule |
| `routing_rules` | `id`, `position`, `name`, `condition`, `strategy`, `member_ids` (uuid[]) or `team_id`, `fallback_membership_id`, `active`, `created_by_membership_id` |
| `routing_settings` | PK `workspace_id`, `fallback_membership_id`, `version` of the whole list |
| `routing_states` | PK `(workspace_id, routing_rule_id)`, `last_membership_id`; locked during a choice |

Purger (B2 `purge`): all AUT tables. Rule counters for the budget are read from `automation_runs` per hour (indexed), not cached, until measured.

## G. API

YAML in `docs/openapi/modules/automation/`.

| Operation ID | Method and path | Permission | Notes |
|---|---|---|---|
| `listAutomationRules`, `getAutomationRule` | GET `/{workspaceId}/automation-rules…` | `automation.read` | With current version, status, pause reason, runs in the last 24 hours |
| `createAutomationRule`, `saveAutomationRuleVersion` | POST `/{workspaceId}/automation-rules`, `…/{ruleId}/versions` | `automation.manage` | `{name?, trigger, condition, steps, ceiling}`; 400 `RULE_INVALID` naming the path; 409 `RULE_LIMIT` |
| `activateAutomationRule`, `pauseAutomationRule`, `disableAutomationRule` | POST `…/{ruleId}/activate` etc. | `automation.manage` | `{expectedVersion}`; activation re-validates |
| `dryRunAutomationRule` | POST `/{workspaceId}/automation-rules/dry-run` | `automation.manage` | `{name?, recordId, trigger, condition, steps, ceiling}`; 400 `RULE_INVALID`; 404 for a record the caller cannot see |
| `listAutomationRuns`, `getAutomationRun` | GET `/{workspaceId}/automation-runs…` | `automation.read` | `ruleId?`, `status?`, `recordId?`, `cursor?` |
| `retryAutomationRun` | POST `…/{runId}/retry` | `automation.manage` | Only `FAILED`; skips recorded steps |
| `listAutomationCatalogue` | GET `/{workspaceId}/automation-catalogue` | `automation.read` | Triggers, actions and their parameter schemas |
| `listRoutingRules`, `saveRoutingRules`, `testRouting` | `/{workspaceId}/routing-rules…` | read: `automation.read`; write and test: `routing.manage` | Save (PUT) replaces the ordered list and the fallback with `expectedVersion`; 400 `ROUTING_INVALID` names the path (`rules[0].memberIds`), 409 on another version. Test (POST `…/test`, `{leadId}`, 20 a minute) returns `{leadName, outcome, ruleId, memberName}` and takes no turn |

## H. Cross-module contracts

| Used | Purpose |
|---|---|
| Events promoted with AUT as a named consumer (D28): `leads.lead-created`, `leads.lead-assigned` (also NTF), `leads.lead-status-changed`, `leads.lead-converted`, `acquisition.lead-captured`, `customers.contact-created`, `customers.company-created`, `sales.deal-created`, `sales.deal-assigned` (also NTF), `sales.deal-stage-changed`, `sales.deal-won` (exists), `sales.deal-lost`, `engagement.task-completed`, `communication.message-received` (also NTF) | Event triggers; payloads IDs and minimal change facts |
| Owners' public commands as `AUTOMATION` principal: ENG `createTask`, `logActivity` (note); LEA, CUS, SAL `assign`, `update` (tags, custom fields, lifecycle stage); NTF `notify` | Actions |
| PLT condition engine (B8), B1 principal, B2, outbox, jobs; CFG descriptors; TEN `can`, author checks, `membership-deactivated` and role-changed events | |

| Offered | Purpose |
|---|---|
| B2 participant for Leads' `assignment-policy` | Routing at creation (BR-AUT-013) |
| NTF `notify` (called, not an event) | `AUTOMATION_PAUSED` to the author and Admins when a rule pauses itself |

**Changes to other modules (proposed with D135):** Leads defines `assignment-policy` and accepts `owner: "route"`; Acquisition capture sources and forms gain the owner setting "Routing rules" and `owner_applied = ROUTED`; Tenancy emits `membership-role-changed` for AUT; the event catalog promotes the events above.

## I. Security

**Threats** (threat-model section 3o on acceptance):

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-149 | E | A rule does more than its author could | Ceiling ⊆ delegable ∩ author's permissions, fixed per version, checked per step; pause on author change | AC-AUT-008 | Low |
| TM-150 | D | Rules trigger each other in a loop or fire on every update | Depth limit, cooldown, budget, auto-pause, notification | AC-AUT-009 | Low |
| TM-151 | T | A rule configuration runs code or queries | Closed triggers and actions; parameter schemas; conditions through the one compiler | AC-AUT-001 | Low |
| TM-152 | R | Nobody can tell which rule changed a record | Audit by owners with actor kind `AUTOMATION`, rule ID and run ID; run history | AC-AUT-011 | Low |
| TM-153 | I | A dry run reveals records the caller cannot see | Dry run only on records visible to the caller | AC-AUT-010 | Low |
| TM-154 | T | Concurrent routing gives two leads the same turn or a lead to an inactive member | Locked round-robin row; eligibility checked inside Leads' unit of work | AC-AUT-014 | Low |

## J. UI and UX

Mockups: [settings-automation.html](../../../design/mockups/settings-automation.html) (rules, run history, lead routing) and [automation-rule.html](../../../design/mockups/automation-rule.html) (the rule builder with dry run).

| View | Where | Content |
|---|---|---|
| Automation | Settings → Automation (Owners, Admins; Managers read-only) | Rules table: name, trigger in words, status (with pause reason), runs in 24 hours, failures; New rule; Run history tab with filters |
| Rule builder | `/settings/automation/{ruleId}` | Three blocks reading as a sentence: **When** (trigger picker with options), **If** (the same filter builder as lists), **Then** (ordered steps, each a card with its parameters); "What this rule may do" (ceiling) chosen by the author; Try on a record (dry run result inline); Save, Activate |
| Run | Run history row → panel | Trigger, record (link if visible), each step with its result |
| Lead routing | Settings → Automation, "Lead routing" tab | Ordered rules (up and down buttons), each with switch, condition summary, strategy, members; workspace fallback; "Test with a lead". Every change is saved at once |
| Record history | Existing audit and history panels | "By rule *New web lead follow-up*" as the actor |

States per ui-ux §10. A paused rule shows a banner with the reason and the fix.

## K. Non-functional

| Item | Target (proposed) |
|---|---|
| Event to completed run (3 steps) | p95 under 10 s with an idle queue |
| Condition evaluation | One indexed query; p95 under 20 ms (D108 measurement in M20-C01) |
| Schedule trigger over 100,000 records | Completes within the period in pages of 500 without delaying event runs (separate queue) |
| Routing choice inside lead creation | p95 under 20 ms |

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-AUT-001 | Unit | Catalogue schemas: every trigger and action parameter, rejections of unknown entries, step limits |
| TC-AUT-002 | Integration | Rules, versions, states, limits, permissions, author changes |
| TC-AUT-003 | Integration | Event dispatch, condition on current state, steps through owners as `AUTOMATION`, idempotent steps, failure and retry, audit |
| TC-AUT-004 | Integration | Runaway control: depth, cooldown, budget, auto-pause, notifications |
| TC-AUT-005 | Integration | Schedule triggers: daily and relative-date, time zone, once per period, paging |
| TC-AUT-006 | Integration | Routing: strategies, eligibility, fallback, concurrency, capture and API paths, submission record |
| TC-AUT-007 | Simulation | Rule sets replayed on generated event streams to show no loop exceeds the limits and every run is explained |
| TC-AUT-008 | Browser | Automation list, builder, dry run, run history, routing; states; 390 and 1440 px; keyboard |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-AUT-001 to AC-AUT-018.

## M. Plan (milestone M20; chores in the [roadmap](../../implementation-plan.md#m20--automation-and-routing))

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M20-C01 | Events promoted in Leads, Customers, Sales, Engagement, Acquisition and Conversations; rules, versions, catalogue, dispatcher, conditions, runs and steps, authority, runaway control | AC-AUT-001–009, 011, 017 | M19 done, M12-C07 |
| M20-C02 | Schedule triggers | AC-AUT-012 | M20-C01 |
| M20-C03 | Builder, dry run, run history UI | AC-AUT-010, 016 | M20-C01 |
| M20-C04 | Lead routing: rules, `assignment-policy` in Leads, "Routing rules" owner setting in Acquisition, public API `route` | AC-AUT-013–015, 018 | M20-C01 |

## N. Readiness

**Built** (M20, D186 to D189).

`[OPEN]`: run history retention (90 days now, D188); the runaway numbers (depth 3, 60-second cooldown, 1,000 runs per hour, 300 per rule) to confirm; whether a rule on a schedule needs a limit on how many records it may take in a day (none now, D187); 100 members per routing rule (D189). Stage moves and customer email by rule stay out until the owner decides otherwise.
