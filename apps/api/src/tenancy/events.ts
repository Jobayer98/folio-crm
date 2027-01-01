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

/** EVT-tenancy.workspace-suspended.v1 and EVT-tenancy.workspace-reactivated.v1. The workspace is the event's own; why it happened is not told. */
export const workspaceSuspendedEvent = { type: "tenancy.workspace-suspended", version: 1 } as const;
export const workspaceReactivatedEvent = { type: "tenancy.workspace-reactivated", version: 1 } as const;

/** EVT-tenancy.workspace-timezone-changed.v1: what others worked out in the workspace's time zone is to be worked out again. */
export const workspaceTimezoneChangedEvent = { type: "tenancy.workspace-timezone-changed", version: 1 } as const;
export async function workspaceTimezoneChanged(tx: Transaction, actorMembershipId: string) {
  await outbox.add(tx, { ...workspaceTimezoneChangedEvent, payload: {}, actorMembershipId });
}

/** EVT-tenancy.membership-role-changed.v1: a member holds another role from now on. */
export const membershipRoleChangedEvent = { type: "tenancy.membership-role-changed", version: 1 } as const;
export interface MembershipRoleChangedPayloadV1 {
  membershipId: string;
  from: string;
  to: string;
}
export async function membershipRoleChanged(tx: Transaction, payload: MembershipRoleChangedPayloadV1, actorMembershipId: string) {
  await outbox.add(tx, { ...membershipRoleChangedEvent, payload: { ...payload }, actorMembershipId });
}
