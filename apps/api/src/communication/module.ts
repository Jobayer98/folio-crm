import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { FilesModule } from "../files/module.js";
import { IntegrationsModule } from "../integrations/module.js";
import { LeadsModule } from "../leads/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { ChannelAccounts } from "./accounts.js";
import { Gmail } from "./adapters/email/gmail.js";
import { Microsoft365 } from "./adapters/email/microsoft.js";
import { AttachmentsController } from "./attachments-controller.js";
import { Attachments } from "./attachments.js";
import { ConversationAudience } from "./audience.js";
import { ChannelAccountsController, ConversationLinksController, ConversationsController, InboxesController, MessageBodyController } from "./controller.js";
import { ConversationLinks } from "./conversations.js";
import { ConsentController } from "./consent-controller.js";
import { ConsentMerge } from "./consent-merge.js";
import { Consents } from "./consent.js";
import { CommunicationErasure } from "./erasure.js";
import { Conversations } from "./inbox.js";
import { Inboxes } from "./inboxes.js";
import { ConversationReports } from "./reports.js";
import { SendingController, TemplatesController } from "./sending-controller.js";
import { Sending } from "./sending.js";
import { CommunicationMerge } from "./merge.js";
import { MailboxSync } from "./sync.js";
import { MessageTemplates } from "./templates.js";
import { ConversationTimeline } from "./timeline.js";

/** Conversations: mailbox accounts on Integrations connections, the inboxes they feed, and the mail they bring in. */
@Module({
  imports: [AuthModule, TenancyModule, IntegrationsModule, LeadsModule, FilesModule],
  // SendingController first: its fixed address "sending" would otherwise be read as an account's ID.
  controllers: [SendingController, TemplatesController, ChannelAccountsController, InboxesController, ConversationsController, MessageBodyController, ConversationLinksController, AttachmentsController, ConsentController],
  providers: [ChannelAccounts, Inboxes, MailboxSync, ConversationAudience, Attachments, Conversations, ConversationReports, ConversationLinks, Sending, MessageTemplates, Gmail, Microsoft365, CommunicationMerge, ConversationTimeline, CommunicationErasure, Consents, ConsentMerge],
  exports: [Conversations, ConversationReports],
})
export class CommunicationModule {}
