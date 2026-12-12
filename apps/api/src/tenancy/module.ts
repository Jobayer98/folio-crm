import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyController } from "./controller.js";
import { InvitationAcceptanceController, InvitationsController } from "./invitations-controller.js";
import { InvitationMail } from "./invitation-mail.js";
import { Invitations } from "./invitations.js";
import { DeliveryAddresses } from "./delivery.js";
import { MemberDirectory } from "./directory.js";
import { Memberships } from "./memberships.js";
import { WorkspacePipeline } from "./pipeline.js";
import { Teams } from "./teams.js";
import { TeamsController } from "./teams-controller.js";
import { Workspaces } from "./workspaces.js";

@Module({
  imports: [AuthModule],
  controllers: [TenancyController, InvitationsController, InvitationAcceptanceController, TeamsController],
  providers: [Workspaces, Memberships, Invitations, InvitationMail, Teams, WorkspacePipeline, MemberDirectory, DeliveryAddresses],
  exports: [WorkspacePipeline, MemberDirectory, DeliveryAddresses],
})
export class TenancyModule {}
