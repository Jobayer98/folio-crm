import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { IntegrationsModule } from "../integrations/module.js";
import { LeadsModule } from "../leads/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { ChannelAccounts } from "./accounts.js";
import { ConversationAudience } from "./audience.js";
import { ChannelAccountsController, ConversationLinksController, ConversationsController, InboxesController } from "./controller.js";
import { ConversationLinks } from "./conversations.js";
import { CommunicationErasure } from "./erasure.js";
import { Conversations } from "./inbox.js";
import { Inboxes } from "./inboxes.js";
import { MailboxSync } from "./sync.js";

/** Conversations: mailbox accounts on Integrations connections, the inboxes they feed, and the mail they bring in. */
@Module({
  imports: [AuthModule, TenancyModule, IntegrationsModule, LeadsModule],
  controllers: [ChannelAccountsController, InboxesController, ConversationsController, ConversationLinksController],
  providers: [ChannelAccounts, Inboxes, MailboxSync, ConversationAudience, Conversations, ConversationLinks, CommunicationErasure],
})
export class CommunicationModule {}
