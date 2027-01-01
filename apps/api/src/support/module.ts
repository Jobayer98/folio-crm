import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { NotificationsModule } from "../notifications/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { TicketClosing } from "./closing.js";
import { ConversationTicketController, InboxTicketsController, SupportSettingsController, TicketsController } from "./controller.js";
import { SupportErasure } from "./erasure.js";
import { InboxTickets } from "./inbox-tickets.js";
import { SupportMerge } from "./merge.js";
import { TicketConversations } from "./observer.js";
import { SupportReports } from "./report.js";
import { SlaSettings } from "./sla-settings.js";
import { TicketSubjects } from "./subjects.js";
import { TicketTargets } from "./targets.js";
import { Tickets } from "./tickets.js";

/** Support: tickets for the problems of the workspace's customers, from conversations or by hand. */
@Module({
  imports: [AuthModule, TenancyModule, NotificationsModule],
  controllers: [TicketsController, ConversationTicketController, InboxTicketsController, SupportSettingsController],
  providers: [Tickets, InboxTickets, TicketConversations, TicketClosing, TicketTargets, TicketSubjects, SlaSettings, SupportMerge, SupportErasure, SupportReports],
  exports: [Tickets, SupportReports],
})
export class SupportModule {}
