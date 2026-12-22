import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { tasks } from "@folio/database/schema/engagement";
import { append } from "../audit/public.js";
import { taskAssigned } from "./events.js";
import { EventHandlers, WorkRefused, type StoredEvent, type Transaction } from "../platform/public.js";
import { dealWonEvent, wonDeal, type DealWonPayloadV1 } from "../sales/public.js";
import { memberActor } from "../tenancy/public.js";

const DUE_DAYS = 7;
const MAX_TITLE = 200;

class InvalidEvent extends WorkRefused {
  readonly code = "INVALID_EVENT";
}

/** Creates the onboarding task when a deal is first won (BR-ENG-020). Runs in the worker. */
@Injectable()
export class OnboardingTasks implements OnModuleInit {
  constructor(@Inject(EventHandlers) private readonly handlers: EventHandlers) {}

  onModuleInit() {
    this.handlers.register({ name: "engagement.onboarding-task", ...dealWonEvent, handle: (tx, event) => this.create(tx, event) });
  }

  /**
   * One task for each deal, ever (BR-ENG-003): a repeated event, or a deal won again, meets the unique source deal and
   * changes nothing, even when that task was finished or its deal reopened.
   */
  private async create(tx: Transaction, event: StoredEvent): Promise<void> {
    const { dealId, stageHistorySequence } = (event.payload ?? {}) as Partial<DealWonPayloadV1>;
    if (!event.workspaceId || typeof dealId !== "string" || !Number.isInteger(stageHistorySequence)) {
      throw new InvalidEvent("The deal-won event has an invalid payload.");
    }
    const { workspaceId } = event;
    const won = await wonDeal(tx, workspaceId, dealId, stageHistorySequence as number);
    if (!won) throw new InvalidEvent("The deal-won event names no close of this workspace.");
    // Locked until commit, so the owner cannot be deactivated in between.
    const owner = won.ownerMembershipId ? await memberActor(tx, { workspaceId }, won.ownerMembershipId) : null;
    const [created] = await tx
      .insert(tasks)
      .values({
        workspaceId,
        title: onboardingTitle(won.title),
        dueAt: new Date(won.closedAt.getTime() + DUE_DAYS * 24 * 60 * 60 * 1000),
        dealId,
        assigneeMembershipId: owner?.membershipId ?? null,
        source: "ONBOARDING",
        sourceDealId: dealId,
      })
      .onConflictDoNothing({ target: [tasks.workspaceId, tasks.sourceDealId] })
      .returning({ id: tasks.id, title: tasks.title, dueAt: tasks.dueAt, assigneeMembershipId: tasks.assigneeMembershipId });
    if (!created) return;
    await append(tx, { type: "SYSTEM", workspaceId }, {
      action: "task.created",
      entityType: "task",
      entityId: created.id,
      changes: {
        title: created.title,
        dueAt: created.dueAt.toISOString(),
        priority: "NORMAL",
        assigneeMembershipId: created.assigneeMembershipId,
        target: { type: "deal", id: dealId },
        source: "ONBOARDING",
      },
    });
    await taskAssigned(tx, { taskId: created.id, from: null, to: created.assigneeMembershipId, actorMembershipId: null });
  }
}

/** "Onboard: {deal title}", cut at a whole character to fit a task's title. */
export const onboardingTitle = (dealTitle: string) => Array.from(`Onboard: ${dealTitle}`).slice(0, MAX_TITLE).join("").trimEnd();
