import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { TicketClosing } from "./closing.js";
import { ConversationTicketController, InboxTicketsController, TicketsController } from "./controller.js";
import { SupportErasure } from "./erasure.js";
import { InboxTickets } from "./inbox-tickets.js";
import { SupportMerge } from "./merge.js";
import { TicketConversations } from "./observer.js";
import { Tickets } from "./tickets.js";

/** Support: tickets for the problems of the workspace's customers, from conversations or by hand. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [TicketsController, ConversationTicketController, InboxTicketsController],
  providers: [Tickets, InboxTickets, TicketConversations, TicketClosing, SupportMerge, SupportErasure],
  exports: [Tickets],
})
export class SupportModule {}
