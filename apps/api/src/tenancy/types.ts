import { type ModuleKey, moduleKeys } from "../platform/public.js";
import { ApiProperty, ApiPropertyOptional, type ApiPropertyOptions } from "@nestjs/swagger";
import {
  builtInRoles,
  grantScopes,
  invitationRoles,
  membershipStatuses,
  workspaceRoles,
  type BuiltInRole,
  type GrantScope,
  type InvitationRole,
  type MembershipStatus,
  type WorkspaceRole,
} from "@folio/contracts/tenancy";

// Swagger mirrors of docs/openapi/modules/tenancy/schemas.yaml for the migration bridge (pnpm api:check).
// Runtime validation uses the Zod schemas in @folio/contracts/tenancy, not these classes.
const name = { type: String, minLength: 1, maxLength: 200 } as const;
const currency = { type: String, pattern: "^[A-Z]{3}$" } as const;
const timezone = { type: String, minLength: 1, maxLength: 64 } as const;
const region = { type: String, nullable: true, pattern: "^[A-Z]{2}$" } as const;
const role = { enum: workspaceRoles, enumName: "WorkspaceRole" } as const;

export class CreateWorkspaceInput {
  @ApiProperty(name) name!: string;
  @ApiProperty(currency) currency!: string;
  @ApiProperty(timezone) timezone!: string;
  @ApiPropertyOptional(region) defaultPhoneRegion?: string | null;
}
export class UpdateWorkspaceInput {
  @ApiProperty({ type: "integer", minimum: 1, maximum: 2147483647 }) expectedVersion!: number;
  @ApiPropertyOptional(name) name?: string;
  @ApiPropertyOptional(currency) currency?: string;
  @ApiPropertyOptional(timezone) timezone?: string;
  @ApiPropertyOptional(region) defaultPhoneRegion?: string | null;
}
export class Workspace {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: String, maxLength: 200 }) name!: string;
  @ApiProperty(currency) currency!: string;
  @ApiProperty({ type: Boolean }) currencyLocked!: boolean;
  @ApiProperty({ type: String, maxLength: 64 }) timezone!: string;
  @ApiProperty(region) defaultPhoneRegion!: string | null;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty({ type: String, format: "date-time" }) createdAt!: string;
}
export class WorkspaceResponse {
  @ApiProperty({ type: Workspace }) data!: Workspace;
}
export class WorkspaceMfaPolicyInput {
  @ApiProperty({ type: Boolean }) requireMfa!: boolean;
}
export class WorkspaceMfaPolicy {
  @ApiProperty({ type: Boolean }) requireMfa!: boolean;
  @ApiProperty({ type: Boolean, description: "Whether the caller has two-step sign-in, without which they can't require it." }) ownMfa!: boolean;
  @ApiProperty({ type: "integer", minimum: 1 }) memberCount!: number;
  @ApiProperty({ type: "integer", minimum: 0 }) missingCount!: number;
  @ApiProperty({ type: [String], maxItems: 20, description: "Names of active members without it, at most 20." }) missing!: string[];
}
export class WorkspaceMfaPolicyResponse {
  @ApiProperty({ type: WorkspaceMfaPolicy }) data!: WorkspaceMfaPolicy;
}
export class RequestErasureInput {
  @ApiProperty({ type: String, minLength: 1, maxLength: 128 }) password!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 200 }) confirmName!: string;
}
export class ErasureRequested {
  @ApiProperty({ type: String, format: "date-time" }) erasureDueAt!: string;
}
export class ErasureRequestedResponse {
  @ApiProperty({ type: ErasureRequested }) data!: ErasureRequested;
}
export class WorkspaceSummary {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: String, maxLength: 200 }) name!: string;
  @ApiProperty(role) role!: WorkspaceRole;
  @ApiProperty({ type: Boolean }) erasureRequested!: boolean;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) erasureDueAt!: string | null;
  @ApiProperty({ type: Boolean, description: "Closed by Folio (BR-OPS-014): its routes answer 403 WORKSPACE_SUSPENDED." }) suspended!: boolean;
}
export class WorkspaceSuspension {
  @ApiProperty({ type: String, maxLength: 200 }) name!: string;
  @ApiProperty({ type: String, format: "date-time" }) suspendedAt!: string;
  @ApiProperty(role) role!: WorkspaceRole;
  @ApiProperty({ type: [String], description: "Names of the active Owners." }) owners!: string[];
  @ApiProperty({ type: String, nullable: true, description: "Folio's support address, when one is set." }) supportEmail!: string | null;
}
export class WorkspaceSuspensionResponse {
  @ApiProperty({ type: WorkspaceSuspension }) data!: WorkspaceSuspension;
}
export class WorkspaceListResponse {
  @ApiProperty({ type: [WorkspaceSummary] }) data!: WorkspaceSummary[];
}
export class MyMembership {
  @ApiProperty({ type: String, format: "uuid" }) membershipId!: string;
  @ApiProperty(role) role!: WorkspaceRole;
  @ApiProperty({ type: [String] }) permissions!: string[];
  @ApiProperty({ type: String, enum: [...moduleKeys], isArray: true }) modules!: ModuleKey[];
  @ApiProperty({ type: [String] }) features!: string[];
  @ApiProperty({ type: Boolean }) billingEnabled!: boolean;
  @ApiProperty({ type: Boolean }) readOnly!: boolean;
}
export class MyMembershipResponse {
  @ApiProperty({ type: MyMembership }) data!: MyMembership;
}

const membershipStatus = { enum: membershipStatuses, enumName: "MembershipStatus" } as const;

export class Member {
  @ApiProperty({ type: String, format: "uuid" }) membershipId!: string;
  @ApiProperty({ type: String, format: "uuid" }) userId!: string;
  @ApiProperty({ type: String, maxLength: 200 }) name!: string;
  @ApiPropertyOptional({ type: String, format: "email", maxLength: 254 }) email?: string;
  @ApiProperty(role) role!: WorkspaceRole;
  @ApiProperty({ type: String, format: "uuid", nullable: true, description: "Set exactly when role is CUSTOM." }) customRoleId!: string | null;
  @ApiProperty({ type: String, maxLength: 40, nullable: true }) customRoleName!: string | null;
  @ApiProperty(membershipStatus) status!: (typeof membershipStatuses)[number];
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty({ type: String, format: "date-time" }) joinedAt!: string;
}
export class MemberListResponse {
  @ApiProperty({ type: [Member] }) data!: Member[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
export class MemberResponse {
  @ApiProperty({ type: Member }) data!: Member;
}
export class UpdateMembershipInput {
  @ApiProperty({ type: "integer", minimum: 1, maximum: 2147483647 }) expectedVersion!: number;
  @ApiPropertyOptional(role) role?: WorkspaceRole;
  @ApiPropertyOptional({ type: String, format: "uuid", description: "Exactly when role is CUSTOM." }) customRoleId?: string;
  @ApiPropertyOptional({ type: String, enum: ["DEACTIVATED"] }) status?: "DEACTIVATED";
}

const invitationRole = { enum: invitationRoles, enumName: "InvitationRole" } as const;
const uuidString = { type: String, format: "uuid" } as const;
const instantString = { type: String, format: "date-time" } as const;

export class CreateInvitationInput {
  @ApiProperty({ type: String, format: "email", maxLength: 254 }) email!: string;
  @ApiProperty(invitationRole) role!: InvitationRole;
}
export class Invitation {
  @ApiProperty(uuidString) invitationId!: string;
  @ApiProperty({ type: String, format: "email", maxLength: 254 }) email!: string;
  @ApiProperty(invitationRole) role!: InvitationRole;
  @ApiProperty(uuidString) invitedByMembershipId!: string;
  @ApiProperty({ type: String, maxLength: 200 }) invitedByName!: string;
  @ApiProperty(instantString) createdAt!: string;
  @ApiProperty(instantString) expiresAt!: string;
  @ApiProperty({ type: Boolean }) expired!: boolean;
}
export class InvitationResponse {
  @ApiProperty({ type: Invitation }) data!: Invitation;
}
export class InvitationListResponse {
  @ApiProperty({ type: [Invitation] }) data!: Invitation[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
export class InvitationTokenInput {
  @ApiProperty({ type: String, pattern: "^[A-Za-z0-9_-]{43}$" }) token!: string;
}
export class JoinInvitationInput extends InvitationTokenInput {
  @ApiProperty({ type: String, maxLength: 200 }) name!: string;
  @ApiProperty({ type: String, format: "password", minLength: 12, maxLength: 128 }) password!: string;
}
export class InvitationPreview {
  @ApiProperty({ type: String, maxLength: 200 }) workspaceName!: string;
  @ApiProperty(invitationRole) role!: InvitationRole;
  @ApiProperty({ type: String, maxLength: 200 }) invitedByName!: string;
  @ApiProperty({ type: String, maxLength: 254 }) email!: string;
  @ApiProperty({ type: Boolean }) hasAccount!: boolean;
}
export class InvitationPreviewResponse {
  @ApiProperty({ type: InvitationPreview }) data!: InvitationPreview;
}
export class InvitationAcceptance {
  @ApiProperty(uuidString) workspaceId!: string;
  @ApiProperty(uuidString) membershipId!: string;
}
export class InvitationAcceptanceResponse {
  @ApiProperty({ type: InvitationAcceptance }) data!: InvitationAcceptance;
}
export class TeamMember {
  @ApiProperty(uuidString) membershipId!: string;
  @ApiProperty({ type: String, maxLength: 200 }) name!: string;
  @ApiProperty(role) role!: WorkspaceRole;
  @ApiProperty(membershipStatus) status!: MembershipStatus;
  @ApiProperty({ type: Boolean }) isManager!: boolean;
}
export class Team {
  @ApiProperty(uuidString) teamId!: string;
  @ApiProperty({ type: String, maxLength: 200 }) name!: string;
  @ApiProperty(instantString) createdAt!: string;
  @ApiProperty({ type: [TeamMember] }) members!: TeamMember[];
}
export class TeamResponse {
  @ApiProperty({ type: Team }) data!: Team;
}
export class TeamListResponse {
  @ApiProperty({ type: [Team] }) data!: Team[];
}
export class TeamNameInput {
  @ApiProperty(name) name!: string;
}
export class TeamMemberInput {
  @ApiProperty({ type: Boolean }) isManager!: boolean;
}
export class TeamMemberResponse {
  @ApiProperty({ type: TeamMember }) data!: TeamMember;
}

const departmentName = { type: String, minLength: 1, maxLength: 60 } as const;
const departmentTeams: ApiPropertyOptions = { type: [String], format: "uuid", maxItems: 200, uniqueItems: true, required: false };
export class Department {
  @ApiProperty(uuidString) departmentId!: string;
  @ApiProperty({ type: String, maxLength: 60 }) name!: string;
  @ApiProperty({ ...uuidString, nullable: true, description: "The head, a label only; it grants nothing (BR-TEN-034)." }) headMembershipId!: string | null;
  @ApiProperty({ type: String, maxLength: 200, nullable: true }) headName!: string | null;
  @ApiProperty({ type: [String], format: "uuid" }) teamIds!: string[];
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty(instantString) createdAt!: string;
}
export class DepartmentResponse {
  @ApiProperty({ type: Department }) data!: Department;
}
export class DepartmentListResponse {
  @ApiProperty({ type: [Department] }) data!: Department[];
}
export class CreateDepartmentInput {
  @ApiProperty(departmentName) name!: string;
  @ApiProperty({ ...uuidString, nullable: true, required: false }) headMembershipId?: string | null;
  @ApiProperty(departmentTeams) teamIds?: string[];
}
export class UpdateDepartmentInput {
  @ApiProperty({ type: "integer", minimum: 1, maximum: 2147483647 }) expectedVersion!: number;
  @ApiProperty({ ...departmentName, required: false }) name?: string;
  @ApiProperty({ ...uuidString, nullable: true, required: false }) headMembershipId?: string | null;
  @ApiProperty(departmentTeams) teamIds?: string[];
}

const reassignEntityValues = ["LEAD", "CONTACT", "COMPANY", "DEAL", "TASK"];
const reassignmentStatusValues = ["QUEUED", "RUNNING", "COMPLETED", "CANCELLED", "FAILED"];
const memberUuid = { type: String, format: "uuid" } as const;
const counted = { type: "integer", minimum: 0 } as const;

export class PreviewReassignmentInput {
  @ApiProperty(memberUuid) sourceMembershipId!: string;
  @ApiPropertyOptional({ type: Boolean }) openOnly?: boolean;
}
export class CreateReassignmentInput {
  @ApiProperty(memberUuid) sourceMembershipId!: string;
  @ApiProperty(memberUuid) targetMembershipId!: string;
  @ApiProperty({ type: "array", items: { type: "string", enum: reassignEntityValues }, minItems: 1, maxItems: 5, uniqueItems: true }) entities!: string[];
  @ApiProperty({ type: Boolean }) openOnly!: boolean;
}
export class ReassignmentVersionInput {
  @ApiProperty({ type: "integer", minimum: 1, maximum: 2147483647 }) expectedVersion!: number;
}
export class ReassignmentPreviewCount {
  @ApiProperty({ type: String, enum: reassignEntityValues }) entity!: string;
  @ApiProperty(counted) count!: number;
}
export class ReassignmentPreview {
  @ApiProperty({ type: [ReassignmentPreviewCount] }) counts!: ReassignmentPreviewCount[];
}
export class ReassignmentPreviewResponse {
  @ApiProperty({ type: ReassignmentPreview }) data!: ReassignmentPreview;
}
export class ReassignmentMember {
  @ApiProperty(memberUuid) membershipId!: string;
  @ApiProperty({ type: String }) name!: string;
}
export class ReassignmentCount {
  @ApiProperty({ type: String, enum: reassignEntityValues }) entity!: string;
  @ApiProperty({ ...counted, description: "What the preview counted when the job was created." }) preview!: number;
  @ApiProperty(counted) moved!: number;
  @ApiProperty({ ...counted, description: "Records changed by someone else during the job, left as they were." }) skipped!: number;
  @ApiProperty({ type: Boolean, description: "Every record of this kind has been looked at." }) done!: boolean;
}
export class ReassignmentJob {
  @ApiProperty(memberUuid) id!: string;
  @ApiProperty({ type: ReassignmentMember }) source!: ReassignmentMember;
  @ApiProperty({ type: ReassignmentMember }) target!: ReassignmentMember;
  @ApiProperty({ type: Boolean }) openOnly!: boolean;
  @ApiProperty({ type: String, enum: reassignmentStatusValues }) status!: string;
  @ApiProperty({ type: [ReassignmentCount], minItems: 1, maxItems: 5 }) counts!: ReassignmentCount[];
  @ApiProperty({ type: String, nullable: true }) failureCode!: string | null;
  @ApiProperty({ type: ReassignmentMember }) createdBy!: ReassignmentMember;
  @ApiProperty({ type: "integer", minimum: 1, maximum: 2147483647 }) version!: number;
  @ApiProperty({ type: String, format: "date-time" }) createdAt!: string;
  @ApiProperty({ type: String, format: "date-time" }) updatedAt!: string;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) finishedAt!: string | null;
}
export class ReassignmentResponse {
  @ApiProperty({ type: ReassignmentJob }) data!: ReassignmentJob;
}
export class ReassignmentListResponse {
  @ApiProperty({ type: [ReassignmentJob] }) data!: ReassignmentJob[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}

const grantScope = { type: String, enum: [...grantScopes, null], nullable: true } as const;
const roleGrants: ApiPropertyOptions = { type: () => [RoleGrant], minItems: 1, maxItems: 100 };
export class RoleGrant {
  @ApiProperty({ type: String, pattern: "^[a-z]+(-[a-z]+)*([.][a-z]+)+$", maxLength: 60 }) permission!: string;
  @ApiProperty({ ...grantScope, description: "Set for record permissions only (BR-TEN-035)." }) scope!: GrantScope | null;
}
export class CustomRole {
  @ApiProperty(uuidString) roleId!: string;
  @ApiProperty({ type: String, maxLength: 40 }) name!: string;
  @ApiProperty({ type: String, maxLength: 200, nullable: true }) description!: string | null;
  @ApiProperty({ type: [RoleGrant] }) grants!: RoleGrant[];
  @ApiProperty({ type: "integer", minimum: 0, description: "Active members holding the role." }) holderCount!: number;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty(instantString) createdAt!: string;
  @ApiProperty(instantString) updatedAt!: string;
}
export class BuiltInRoleView {
  @ApiProperty({ enum: builtInRoles, enumName: "BuiltInRole" }) role!: BuiltInRole;
  @ApiProperty({ type: [String] }) permissions!: string[];
  @ApiProperty({ type: "integer", minimum: 0 }) holderCount!: number;
}
export class RoleResponse {
  @ApiProperty({ type: CustomRole }) data!: CustomRole;
}
export class RoleListResponse {
  @ApiProperty({ type: [CustomRole] }) data!: CustomRole[];
  @ApiProperty({ type: [BuiltInRoleView], description: "The built-in roles, read-only." }) builtIn!: BuiltInRoleView[];
}
export class CreateRoleInput {
  @ApiProperty({ type: String, minLength: 1, maxLength: 40 }) name!: string;
  @ApiPropertyOptional({ type: String, maxLength: 200, nullable: true }) description?: string | null;
  @ApiProperty(roleGrants) grants!: RoleGrant[];
}
export class UpdateRoleInput {
  @ApiProperty({ type: "integer", minimum: 1, maximum: 2147483647 }) expectedVersion!: number;
  @ApiPropertyOptional({ type: String, minLength: 1, maxLength: 40 }) name?: string;
  @ApiPropertyOptional({ type: String, maxLength: 200, nullable: true }) description?: string | null;
  @ApiPropertyOptional(roleGrants) grants?: RoleGrant[];
}

export class RecordShare {
  @ApiProperty(uuidString) shareId!: string;
  @ApiProperty({ type: String, enum: ["MEMBER", "TEAM"] }) granteeType!: "MEMBER" | "TEAM";
  @ApiProperty(uuidString) granteeId!: string;
  @ApiProperty({ type: String, maxLength: 200 }) granteeName!: string;
  @ApiProperty({ type: String, enum: ["READ", "EDIT"] }) access!: "READ" | "EDIT";
  @ApiProperty(uuidString) createdByMembershipId!: string;
  @ApiProperty(instantString) createdAt!: string;
}
export class RecordShareResponse {
  @ApiProperty({ type: RecordShare }) data!: RecordShare;
}
export class RecordShareListResponse {
  @ApiProperty({ type: [RecordShare] }) data!: RecordShare[];
}
export class ShareRecordInput {
  @ApiProperty({ type: String, enum: ["MEMBER", "TEAM"] }) granteeType!: "MEMBER" | "TEAM";
  @ApiProperty(uuidString) granteeId!: string;
  @ApiProperty({ type: String, enum: ["READ", "EDIT"] }) access!: "READ" | "EDIT";
}