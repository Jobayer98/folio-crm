// Tenancy's public interface. Other contexts import only from here.
export { lockCurrency } from "./currency.js";
export { DeliveryAddresses } from "./delivery.js";
export { workspaceNames, workspacesNamed } from "./names.js";
export {
  MemberDirectory,
  activeMemberCount,
  activeMembershipIds,
  activeWorkspaceIds,
  assertActiveMember, membersWithPermission,
  isActiveMember,
  memberActor,
  workspaceSettings,
  type MemberSummary,
  type WorkspaceSettings,
} from "./directory.js";
export { can, isAdministrator, permissions, permissionsOf, type Permission } from "./permissions.js";
export {
  PrincipalResolverParticipants,
  PrincipalResolvers,
  assertGrantableCeiling,
  auditActorOf,
  delegablePermissions,
  eventActorOf,
  isDelegated,
  memberPrincipal,
  principalCan,
  principalScope,
  type Caller,
  type DelegatedPrincipal,
  type Principal,
  type PrincipalResolver,
} from "./principal.js";
export {
  AcceptsCommandQuery,
  AcceptsMultipart,
  RequirePermission,
  WorksWhenLocked,
  actorOf,
  declaredCommandQuery,
  declaredPermissions,
  resolveActor,
  worksWhenLocked,
  type ActorContext,
} from "./pipeline.js";
// The scope classes are types only here: no other context can construct one (BR-TEN-038).
export { ledTeams, memberScope, membersOfTeam, recordScope, reportScope, teamExists, teamNames, teamsOf, workloadOf, type MemberScope, type RecordScope } from "./scope.js";
export { REASSIGN_BATCH, ReassignParticipants, reassignOrder, type ReassignBatch, type ReassignEntity, type ReassignParticipant } from "./reassign.js";
export { ShareParticipants, recordShareEnded, type ShareParticipant, type ShareableRecord } from "./shares.js";
export { WorkspaceCreatedParticipants, type WorkspaceCreatedParticipant } from "./workspaces.js";
export { membershipDeactivatedEvent, membershipRoleChangedEvent, type MembershipDeactivatedPayloadV1, type MembershipRoleChangedPayloadV1 } from "./events.js";
