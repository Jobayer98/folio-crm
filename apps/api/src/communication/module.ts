import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { IntegrationsModule } from "../integrations/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { ChannelAccounts } from "./accounts.js";
import { ChannelAccountsController, InboxesController } from "./controller.js";
import { CommunicationErasure } from "./erasure.js";
import { Inboxes } from "./inboxes.js";

/** Conversations: mailbox accounts on Integrations connections, and the inboxes they feed. */
@Module({
  imports: [AuthModule, TenancyModule, IntegrationsModule],
  controllers: [ChannelAccountsController, InboxesController],
  providers: [ChannelAccounts, Inboxes, CommunicationErasure],
})
export class CommunicationModule {}
