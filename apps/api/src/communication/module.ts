import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { IntegrationsModule } from "../integrations/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { ChannelAccounts } from "./accounts.js";
import { ChannelAccountsController, ConversationLinksController, InboxesController } from "./controller.js";
import { ConversationLinks } from "./conversations.js";
import { CommunicationErasure } from "./erasure.js";
import { Inboxes } from "./inboxes.js";
import { MailboxSync } from "./sync.js";

/** Conversations: mailbox accounts on Integrations connections, the inboxes they feed, and the mail they bring in. */
@Module({
  imports: [AuthModule, TenancyModule, IntegrationsModule],
  controllers: [ChannelAccountsController, InboxesController, ConversationLinksController],
  providers: [ChannelAccounts, Inboxes, MailboxSync, ConversationLinks, CommunicationErasure],
})
export class CommunicationModule {}
