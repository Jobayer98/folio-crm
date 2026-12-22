import { outbox, type Transaction } from "../platform/public.js";

/** EVT-tenancy.membership-deactivated.v1: a member lost access to the workspace. */
export const membershipDeactivatedEvent = { type: "tenancy.membership-deactivated", version: 1 } as const;
export interface MembershipDeactivatedPayloadV1 {
  membershipId: string;
}

/** Records the deactivation in the caller's transaction; consumers stop what ran in the member's name. */
export async function membershipDeactivated(tx: Transaction, input: { membershipId: string; actorMembershipId: string }) {
  const payload: MembershipDeactivatedPayloadV1 = { membershipId: input.membershipId };
  await outbox.add(tx, { ...membershipDeactivatedEvent, payload: { ...payload }, actorMembershipId: input.actorMembershipId });
}
