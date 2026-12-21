# Autonomous delivery (M06 to M33)

Status: Approved by the owner 2026-12-12 (D84); extended to M33 on 2026-12-21 (D150).
Purpose: the standing instruction under which an agent finishes the remaining milestones without stopping for owner review between chores.
Depends on: [AGENTS.md](../../AGENTS.md), [change management](change-management.md), [session handoff](session-handoff.md).
Authoritative for: approval in advance, the stop list, the per-milestone loop, commit and dependency rules. Where it differs from the review gate in AGENTS.md, this file wins until the owner withdraws it. Everything else in AGENTS.md still applies.

## In plain terms

The owner has approved every remaining chore in advance and will review the whole product once, when all milestones are done. The agent keeps going chore by chore, checks its own work, commits locally, and stops only for the items in the stop list.

## Approval in advance

- Every chore from M06-C03 to M33-C03 is approved in advance by the owner (D84, D150), in the [build order](../implementation-plan.md#build-order). The agent does not wait for review between chores or milestones, and may set a verified chore to `DONE`.
- The evidence for each such chore reads "approved in advance by the owner (D84)" and lists the checks that ran.
- One chore is still active at a time. Scope stays fixed: "Build later" features are prohibited.

## Still ask the owner first

- Production deployment, hosting, domain, email provider and any spending (D08, D11, M10-C04).
- Destructive migrations, data deletion, and pushing to a remote.
- Legal or compliance questions (W10: jurisdiction, retention, erasure period).
- Any decision the agent tried to resolve and could not. Record what was tried first.
- A new service process, broker, database or other architecture change.

Everything else the agent decides. Each decision goes in [decisions.md](../decisions.md) with its trade-offs. When unsure, choose the reversible option. Business rules the owner has not stated are marked `[OPEN]`, never invented.

## Loop for each milestone

1. Read the specification sections and criteria for its chores. Review the design for gaps and contradictions, and report them to the owner in a short list. Keep going on anything they do not block.
2. Write three checklists before coding: implementation, security (tenant isolation, authorization, input validation, audit, secrets) and QA (acceptance criteria, edge and negative cases, wrong-role callers, races, error UI). Put them in the review log.
3. Build chore by chore: contract first, then migration, API, UI.
4. Review the work. Use the code-quality-review and security-assessment skills, and for UI changes frontend-engineering and ui-design.
5. Use subagents for independent work such as code review, security review and research. Check the available skills and agent types first. Give each a narrow task and a clear output.
6. When the milestone is finished, open the running product in the browser and walk through its user flows at desktop and mobile sizes. Check layout, interaction states and console errors. Fix what is found, and record what was checked and what was not.

## Testing

- Run the narrow tests for what changed, plus lint and typecheck for the touched packages.
- Run the full suite once at the end of each milestone.
- Never delete, skip or loosen a test to make it pass.

## Commits

- After a chore is verified, commit locally. Group the changes by purpose (for example contract, migration and API, web UI, docs) with clear messages in the project's style (`feat(api):`, `docs:`).
- Do not push. Do not commit `.env`, `.env.infra` or secrets.
- No agent co-author trailer (AGENTS.md).

## Dependencies

- Add a dependency when there is a concrete need, stated in one sentence in the decision log.
- Prefer well-maintained, widely used packages with a compatible license. Pin the version and commit the lockfile.
- Run `pnpm audit --audit-level high` after adding one. Do not add a package with a high or critical advisory.
- A dependency that changes the architecture is on the stop list.

## Reporting

- Be objective. Report failures and problems plainly. Do not call anything done, secure or tested without evidence.
- Write to the owner in plain, simple English. When asking a question, give two or three options with a recommendation and what each costs.
- At the end of each milestone, report what was built, what the owner should try, open decisions and risks.
