# Change management

Status: Draft for owner review (design program Phase 8, 2026-12-05).
Purpose: who owns each kind of information, which document wins when two disagree, and how an approved document is changed without breaking the chain from objective to test.
Depends on: [decisions](../decisions.md) D15–D19 and D41, [design program](../planning/design-program.md#documentation-reconciliation-plan) (canonical homes, D17), [AGENTS.md](../../AGENTS.md), [CLAUDE.md](../../CLAUDE.md).
Authoritative for: document classes, conflict precedence and the change procedure. Not for: the decisions themselves ([decisions](../decisions.md)) or status ([progress](../progress.md)).

## In plain terms

- Every kind of information has **one home**. Other documents link to it instead of repeating it.
- When two documents disagree, nobody quietly picks one. The conflict is recorded, the **precedence list** below says which is presumed right, and anything touching behaviour, security, data, scope or cost goes to the owner.
- Approved documents change only through a **recorded decision** and a review-log entry. Status documents are updated by whoever does the work. Generated files are never edited by hand.

## 1. Document classes

| Class | Documents | Who may change them | How |
|---|---|---|---|
| **Approved design** | [requirements](../requirements.md), [product](../product/) vision, scope and glossary, [architecture](../architecture/) documents, [workflows](../workflows/), [module specifications and criteria](../modules/), [standards](../standards/README.md) and the documents it maps, [roadmap](../MVP-IMPLEMENTATION-PLAN.md), [prompt.md](../prompt.md), [traceability matrix](../planning/traceability-matrix.md), this folder | Proposed by anyone; applied after owner approval | §3 |
| **Decision record** | [decisions.md](../decisions.md) | Append only. A changed decision is a new decision that supersedes the old one | §3 step 5 |
| **Agent contract** | [AGENTS.md](../../AGENTS.md), [CLAUDE.md](../../CLAUDE.md) | Owner approval. AGENTS.md wins where they differ | §3 |
| **Living status** | [progress.md](../progress.md) (implementation), [design program tracker](../planning/design-program.md#phase-tracker) (design), [docs/README.md](../README.md) "Where we are" | Whoever does the work, in the same change. An agent sets REVIEW, never DONE or Approved | [session handoff](session-handoff.md) |
| **Evidence** | [review-log.md](../review-log.md) | Append only | One entry per chore, phase or approval |
| **Snapshot** | [current-state.md](../planning/current-state.md), [design-validation-report.md](../planning/design-validation-report.md) | Status line only after approval | Later status of a finding is recorded where it is fixed |
| **Generated** | `docs/openapi/generated/openapi.json`, `packages/api-client/src/generated/schema.ts`, `docs/openapi.json`, `packages/contracts/openapi.d.ts` | Nobody by hand | Regenerate with the commands in [CLAUDE.md](../../CLAUDE.md#commands) |
| **Charter** | [post-MVP charters](../modules/post-mvp-charters.md), [communication lifecycle](../workflows/communication-lifecycle.md) | Owner approval | Raised to a full specification before any implementation (D15) |

## 2. Who owns what

Each document states what it is authoritative for in its header. The table lists the kinds of information most often repeated elsewhere. A document that needs one of these links to its owner.

| Information | Owner |
|---|---|
| Product requirements `R*`, non-functional targets, report definitions | [requirements.md](../requirements.md) |
| Objectives `OBJ-*`, personas `P-*`, success measures | [vision](../product/vision.md) |
| Capabilities `CAP-*`, release class, Post-MVP order | [scope](../product/scope.md) |
| Terms | [glossary](../product/glossary.md) |
| Aggregates, lifecycles, global invariants `BR-*`, visibility model | [domain model](../architecture/domain-model.md) |
| Module codes, ownership, dependency direction, contract list | [module registry](../architecture/module-registry.md) |
| Events `EVT-*` | [event catalog](../architecture/event-catalog.md) |
| Workflows `WF-*` and their criteria | [workflows](../workflows/README.md) |
| Module requirements, rules, columns (section F), operation IDs (section G), criteria `AC-*`, tests `TC-*` | Each [module specification](../modules/README.md) and its criteria file |
| HTTP wire contract | Module YAML in [openapi/modules](../openapi/README.md) |
| Table ownership, naming and index conventions | [database design](../database-design.md) |
| Threats `TM-*` and accepted residual risks | [threat model](../architecture/threat-model.md) |
| Environments, secrets inventory, backup and restore | [deployment](../architecture/deployment.md) |
| Frontend rules | [ui-ux.md](../ui-ux.md) |
| Milestones, chores and their criteria | [roadmap](../MVP-IMPLEMENTATION-PLAN.md), [prompt.md](../prompt.md) |
| Links between IDs | [traceability matrix](../planning/traceability-matrix.md) |
| Decisions `D*` | [decisions](../decisions.md) |
| Implementation status | [progress](../progress.md), nowhere else |

## 3. Changing an approved document

1. **Find the owner.** Edit the owning document (§2), not a copy. If the information has no owner, ask where it belongs before writing it.
2. **Trace the impact.** Use the [traceability matrix](../planning/traceability-matrix.md) to list the requirements, criteria, chores and tests affected, and the documents that link to the changed section.
3. **Classify the change.**
   - *Correction*: restores agreement with an approved source; behaviour unchanged. May be batched, as Phase 6 did (D40).
   - *Behaviour change*: a business rule, limit, permission, contract, schema or criterion changes. Needs its own decision.
   - *Scope change*: a capability enters or leaves a release. Goes through [scope](../product/scope.md) first.
4. **Propose before applying.** Write the change and its impact in the review log as REVIEW. Do not edit approved documents ahead of approval, except to prepare a diff the owner asked to see.
5. **Record the decision.** Append `Dnn` to the register and a record with context, choice, alternatives, consequences and status. Use the D19 vocabulary: Proposed, In review, Accepted, Superseded, Blocked. Never edit an accepted record; supersede it.
6. **Apply in dependency order.** Owner first, then dependants: specification → criteria → roadmap and prompt.md → matrix → status documents. IDs are never reused; a withdrawn item keeps its ID and is marked withdrawn (D18).
7. **Check.** Re-run the link and anchor check and the traceability check (§5). Update each changed document's status line.
8. **Log and stop.** Append the evidence to the review log and wait for approval.

A change to code that contradicts an approved specification is a defect in the code, unless the specification records the built behaviour (as the Identity specification does). Fix the code or propose a specification change; do not leave them disagreeing.

## 4. When documents disagree

Nobody resolves a contradiction silently (AGENTS.md). Record it in the review log, then:

- If it affects security, data loss, tenant isolation, scope or cost, **stop and ask the owner** one specific question.
- Otherwise presume the higher entry below is right, record the choice, and propose the correction to the lower document.

| Rank | Source | Note |
|---|---|---|
| 1 | The owner's explicit instruction in the session | Recorded as a decision before it is relied on |
| 2 | Accepted decisions in [decisions.md](../decisions.md), latest first | A later accepted decision supersedes an earlier one it names |
| 3 | [AGENTS.md](../../AGENTS.md), then [CLAUDE.md](../../CLAUDE.md) | Execution rules only; they do not define product behaviour |
| 4 | [Requirements](../requirements.md), [scope](../product/scope.md) and [workflows](../workflows/README.md) | What the product must do |
| 5 | [Domain model](../architecture/domain-model.md), [module registry](../architecture/module-registry.md), [event catalog](../architecture/event-catalog.md), [threat model](../architecture/threat-model.md) | Global structure and invariants; specifications may refine but not contradict them |
| 6 | The owning module specification and its criteria | For everything §2 assigns to it |
| 7 | Cross-cutting standards ([security](../security.md), [validation](../validation-standards.md), [testing](../testing.md), [ui-ux](../ui-ux.md), [api-contracts](../api-contracts.md), [database design](../database-design.md)) | Apply wherever a specification is silent |
| 8 | [Roadmap](../MVP-IMPLEMENTATION-PLAN.md), [prompt.md](../prompt.md), [traceability matrix](../planning/traceability-matrix.md) | Derived; they never override a specification |
| 9 | Overviews ([README](../README.md), [architecture.md](../architecture.md), [ui-design.md](../ui-design.md)) | Summaries; correct them to match |

A Proposed decision (D01–D14 today) ranks with the document that states it: the build follows it, but it does not override an approved specification.

## 5. Checks after any documentation change

| Check | What it proves | How today |
|---|---|---|
| Links and anchors | Every relative link and `#anchor` resolves | Script run by the agent (Phases 6–8); not yet in the repository (V-31) |
| Traceability | Every criterion exists, names a test and is owned by exactly one chore; matrix columns equal the specification rows | Script run by the agent (Phase 7); not yet in the repository (V-31) |
| Generated contract | Bundle and client types match the YAML | `pnpm api:check` |
| Status consistency | progress.md, the tracker and README agree | By reading; covered by the [session handoff](session-handoff.md#ending-a-session) |

## 6. Approval gates

The full list is in AGENTS.md and the engineering standards. For documentation, the owner approves: any change to an approved document, every decision, accepting a chore or phase, and anything recorded as a business rule. An agent may, without approval, update living status and append evidence for the work it did, and fix broken links in a change it is already making.
