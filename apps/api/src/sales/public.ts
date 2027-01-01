// Sales' public interface. Other contexts import only from here.
import type { Transaction } from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";
import { createDealIn, dealWonEvent } from "./deals.js";

/** `assertVisible`: Engagement checks that an activity's deal exists and is visible (404 otherwise). */
export { assertVisible } from "./references.js";
/** `dealIdsFor`: Engagement composes company timelines from the visible deals of the company. */
export { dealIdsFor, type DealRelation } from "./references.js";
/** Sales operations edits a deal's quotes as the member may edit the deal, and tells the deal's owner about them. */
export { assertEditable, dealCompanyId, dealOwners } from "./references.js";
/** `contactIdsOfDeal`: Conversations shows a deal the emails of its contacts. */
export { contactIdsOfDeal } from "./references.js";
/** `primaryContactOf`: Calendar invites a deal's primary contact to a meeting. */
export { primaryContactOf } from "./references.js";
/** `summaries`: Engagement names a task's deal. */
export { summaries, type DealSummary } from "./references.js";
/** `wonDeal`: what Engagement needs for the onboarding task of a close. */
export { wonDeal, type WonDeal } from "./references.js";

/**
 * `EVT-sales.deal-won.v1`: written to the Platform outbox in every transaction that closes a deal as Won. Payload
 * `{dealId, stageHistorySequence}`. Consumers must deduplicate: a reopened deal can be won again.
 */
export { dealWonEvent };
export interface DealWonPayloadV1 {
  dealId: string;
  stageHistorySequence: number;
}

/**
 * `createDealForConversion`: the same rules as `createDeal` inside the caller's unit of work: an active Open stage of
 * the pipeline (400 STAGE_NOT_OPEN, STAGE_ARCHIVED, STAGE_NOT_IN_PIPELINE), visible and active company and contact, the
 * CREATED history entry, `deal.created` audit and the currency lock if it is the first deal. The converted contact is
 * the primary contact. `owner` is the lead's owner, already checked to be active by the caller (BR-LEA-017). Returns
 * the deal ID.
 */
export async function createDealForConversion(
  tx: Transaction,
  actor: ActorContext,
  owner: string,
  input: { title: string; amount: string; pipelineId: string; stageId: string; companyId?: string | null | undefined; contactId: string },
): Promise<string> {
  const created = await createDealIn(
    tx,
    actor,
    {
      title: input.title,
      amount: input.amount,
      pipelineId: input.pipelineId,
      stageId: input.stageId,
      companyId: input.companyId ?? null,
      contacts: [{ contactId: input.contactId, isPrimary: true }],
    },
    async () => owner,
  );
  return created.id;
}

/** Analytics runs filters over visible deals through `SalesQueries`. */
export { SalesQueries } from "./queries.js";
export { DealListResponse } from "./types.js";
/** Dashboard figures and the funnel over visible deals. */
export { SalesReports, type MemberDeals, type SalesAggregates } from "./reports.js";
/** `visibleDealIds`: Engagement counts only the activities and tasks on deals the actor can see. */
export { visibleDealIds } from "./references.js";
/** `wonByOwner`: Sales operations measures targets by it. */
export { wonByOwner } from "./reports.js";
export {
  dealAssignedEvent,
  dealCreatedEvent,
  dealLostEvent,
  dealStageChangedEvent,
  type DealAssignedPayloadV1,
  type DealCreatedPayloadV1,
  type DealStagePayloadV1,
} from "./events.js";
// Automation evaluates conditions over deals and updates their tags and own fields as a rule.
export { dealConditionTarget } from "./conditions.js";
export { dealFacts } from "./references.js";
export { Deals, type DealView } from "./deals.js";
// Files lets a member attach a file to a deal as they may change it.
export { dealAccess } from "./references.js";
/** The platform's console counts what a business has, never what it is. */
export { dealCount } from "./references.js";
/** Folio's support reads how pipelines are set up, never what is in them, once an Owner allowed it. */
export { pipelineOutlines, type PipelineOutline } from "./pipelines.js";
