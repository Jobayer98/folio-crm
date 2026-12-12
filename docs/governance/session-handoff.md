# Session handoff

Status: Approved 2026-12-05 (D42).
Purpose: how a new working session, human or agent, finds where things stand, what to read for its task, and what it must leave behind so the next session can continue.
Depends on: [AGENTS.md](../../AGENTS.md), [change management](change-management.md), [progress](../progress.md), [design program](../planning/design-program.md).
Authoritative for: the session start and end procedure and the reading order by task. Not for: the execution contract itself (AGENTS.md).

## In plain terms

A session starts by finding out what is in flight, reads only what its task needs, does one unit of work, and ends by writing down what it did, what is unfinished and what comes next. No session relies on memory of an earlier one: everything needed to continue is in the repository.

## Starting a session

1. **See what is in flight.** Run `git status` and `git log --oneline -5`. Uncommitted changes belong to someone: keep them, and ask before touching them.
2. **Find the current state**, in this order:
   - [progress.md](../progress.md) "At a glance" and any chore in `IN_PROGRESS`, `REVIEW` or `BLOCKED`;
   - the last entry of the [review log](../review-log.md), which says what was done last and what is awaiting approval;
   - [decisions needing the owner](../decisions.md#decisions-needing-the-owner) and the [readiness checklist](readiness-checklist.md);
   - for design work, the [design program tracker](../planning/design-program.md#phase-tracker).
3. **Check for a standing instruction.** [Autonomous delivery](autonomous-delivery.md) (D84) approves the remaining chores in advance; follow its stop list.
4. **Pick exactly one unit of work**: one chore, one design phase, or one approved correction package. If the owner named one, use it. If the previous unit is in REVIEW, it waits for approval; do not start the next one (AGENTS.md).
5. **Read for that task** (below), then state the plan, files and acceptance criteria before editing.

## What to read

Always: [AGENTS.md](../../AGENTS.md), [CLAUDE.md](../../CLAUDE.md), [docs/README.md](../README.md), [progress.md](../progress.md), this file.

| Task | Also read |
|---|---|
| **Implementation chore** | The chore's line in [prompt.md](../prompt.md) and its milestone in the [roadmap](../MVP-IMPLEMENTATION-PLAN.md); every specification section and criterion the line cites; the [module registry](../architecture/module-registry.md) entries for the modules touched; the [threat model](../architecture/threat-model.md) section for the milestone; the decisions the specification cites; the [standards index](../standards/README.md) and the standards it maps for the work (always [security](../security.md), [validation](../validation-standards.md), [testing](../testing.md); [ui-ux.md](../ui-ux.md) for frontend; [OpenAPI checklist](../openapi/README.md) for API work) |
| **Design or specification work** | The [design program](../planning/design-program.md) (working protocol and reconciliation plan), [change management](change-management.md), the owning documents in its §2, and the [glossary](../product/glossary.md) |
| **Correction or review** | The report or request being applied, [change management](change-management.md), and every owning document it touches |
| **Owner question** | [docs/README.md](../README.md), then the document that owns the answer |

Read decisions by ID when a document cites them; the whole log is not required reading.

## Ending a session

Before stopping, leave the repository so that a session with no memory of this one can continue.

- [ ] Work is in the owning documents or code, not only in the conversation.
- [ ] Living status is updated in the same change: [progress.md](../progress.md) for chores (REVIEW, never DONE), the design tracker for phases, [docs/README.md](../README.md) "Where we are" when the headline changes.
- [ ] New decisions are appended as Proposed or In review.
- [ ] A [review log](../review-log.md) entry is appended (template below).
- [ ] Checks were run and their exact commands and results recorded; checks not run are named with the reason.
- [ ] Uncommitted work is listed in the entry. Commits happen only when the owner asks.

### Review log entry template

```markdown
### <date> · <chore ID or design phase> · <REVIEW | APPROVED | BLOCKED>

Summary: <one or two sentences>.
Files changed: <list, grouped created / updated>.
Migrations: <none | list>.
Checks: <command → result>, one per line. Not run: <check, reason>.
Manual test steps: <steps and expected results>.
Security and performance notes: <or none>.
Open items and blockers: <IDs and owners>.
Uncommitted: <yes, list | no>.
Next proposed step: <chore or phase>, waiting on <approval or decision>.
```

The chore form follows the AGENTS.md end-of-chore report; a design phase may omit migrations and manual test steps.

## Resuming interrupted work

If a chore is `IN_PROGRESS` with no REVIEW entry, the previous session stopped mid-way. Compare `git status` with the chore's plan in the last review-log entry, finish or roll back only that chore's own changes, and say which in the new entry. Never reset or discard changes you did not make.
