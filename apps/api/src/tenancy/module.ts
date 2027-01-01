import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { AuditController } from "./audit-controller.js";
import { AuditLog } from "./audit-log.js";
import { TenancyController } from "./controller.js";
import { InvitationAcceptanceController, InvitationsController } from "./invitations-controller.js";
import { Erasure } from "./erasure.js";
import { ErasureMail } from "./erasure-mail.js";
import { ErasureParticipants } from "./erasure-participants.js";
import { InvitationMail } from "./invitation-mail.js";
import { Invitations } from "./invitations.js";
import { DeliveryAddresses } from "./delivery.js";
import { MemberDirectory } from "./directory.js";
import { MfaPolicy } from "./mfa-policy.js";
import { Memberships } from "./memberships.js";
import { WorkspacePipeline } from "./pipeline.js";
import { PrincipalResolvers } from "./principal.js";
import { Departments } from "./departments.js";
import { DepartmentsController } from "./departments-controller.js";
import { Roles } from "./roles.js";
import { RolesController } from "./roles-controller.js";
import { Shares } from "./shares.js";
import { SharesController } from "./shares-controller.js";
import { SignalsController } from "./signals-controller.js";
import { Teams } from "./teams.js";
import { TeamsController } from "./teams-controller.js";
import { Suspensions } from "./suspension.js";
import { ClosedWorkspaceHold } from "./work-hold.js";
import { Workspaces } from "./workspaces.js";
import { ReassignmentsController } from "./reassignments-controller.js";
import { Reassignments } from "./reassignments.js";

@Module({
  imports: [AuthModule],
  controllers: [TenancyController, InvitationsController, InvitationAcceptanceController, TeamsController, DepartmentsController, RolesController, SharesController, SignalsController, AuditController, ReassignmentsController],
  providers: [Workspaces, Suspensions, MfaPolicy, ClosedWorkspaceHold, Memberships, Erasure, ErasureMail, ErasureParticipants, Invitations, InvitationMail, Teams, Departments, Roles, Shares, AuditLog, Reassignments, WorkspacePipeline, MemberDirectory, DeliveryAddresses, PrincipalResolvers],
  exports: [WorkspacePipeline, MemberDirectory, DeliveryAddresses, PrincipalResolvers],
})
export class TenancyModule {}
