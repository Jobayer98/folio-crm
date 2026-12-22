import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { IntegrationsModule } from "../integrations/module.js";
import { LeadsModule } from "../leads/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { ChannelAccounts } from "./accounts.js";
import { Gmail } from "./adapters/email/gmail.js";
import { ConversationAudience } from "./audience.js";
import { ChannelAccountsController, ConversationLinksController, ConversationsController, InboxesController } from "./controller.js";
import { ConversationLinks } from "./conversations.js";
import { CommunicationErasure } from "./erasure.js";
import { Conversations } from "./inbox.js";
import { Inboxes } from "./inboxes.js";
import { SendingController, TemplatesController } from "./sending-controller.js";
import { Sending } from "./sending.js";
import { MailboxSync } from "./sync.js";
import { MessageTemplates } from "./templates.js";

/** Conversations: mailbox accounts on Integrations connections, the inboxes they feed, and the mail they bring in. */
@Module({
  imports: [AuthModule, TenancyModule, IntegrationsModule, LeadsModule],
  // SendingController first: its fixed address "sending" would otherwise be read as an account's ID.
  controllers: [SendingController, TemplatesController, ChannelAccountsController, InboxesController, ConversationsController, ConversationLinksController],
  providers: [ChannelAccounts, Inboxes, MailboxSync, ConversationAudience, Conversations, ConversationLinks, Sending, MessageTemplates, Gmail, CommunicationErasure],
})
export class CommunicationModule {}
