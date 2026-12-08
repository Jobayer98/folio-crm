// Sales' public interface (Sales specification §H). Other contexts import only from here (D14).
import type { Transaction } from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";
import { createDealIn, dealWonEvent } from "./deals.js";

/**
 * `EVT-sales.deal-won.v1` (event catalog, REQ-SAL-009): written to the Platform outbox in every transaction that closes
 * a deal as Won. Payload `{dealId, stageHistorySequence}`. Consumed by Engagement in M07.
 */
export { dealWonEvent };
export interface DealWonPayloadV1 {
  dealId: string;
  stageHistorySequence: number;
}

/**
 * Sales §H `createDealForConversion` (REQ-SAL-010, M05-C03): the same rules as `createDeal` inside the caller's unit of
 * work: an active Open stage of the pipeline (400 STAGE_NOT_OPEN, STAGE_ARCHIVED, STAGE_NOT_IN_PIPELINE), visible and
 * active company and contact, the CREATED history entry, `deal.created` audit and the currency lock if it is the first
 * deal. The converted contact is the primary contact. `owner` is the lead's owner, already checked to be active by the
 * caller (BR-LEA-017). Returns the deal ID.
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
