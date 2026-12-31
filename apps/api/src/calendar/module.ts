import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { EngagementModule } from "../engagement/module.js";
import { IntegrationsModule } from "../integrations/module.js";
import { NotificationsModule } from "../notifications/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { GoogleCalendar } from "./adapters/google.js";
import { MicrosoftCalendar } from "./adapters/microsoft.js";
import { Availability } from "./availability.js";
import { CalendarConnections } from "./connections.js";
import { CalendarConnectionsController, CalendarController } from "./controller.js";
import { InvitationMail } from "./invitation-mail.js";
import { Meetings } from "./meetings.js";
import { CalendarParticipants } from "./participants.js";
import { ReminderDelivery } from "./reminder-delivery.js";
import { SyncStore } from "./sync-store.js";
import { CalendarSync } from "./sync.js";

/** Calendar: meetings with customers, their reminders and outcomes, each member's working hours, and the outside calendars they link. */
@Module({
  imports: [AuthModule, TenancyModule, EngagementModule, IntegrationsModule, NotificationsModule],
  controllers: [CalendarController, CalendarConnectionsController],
  providers: [Meetings, Availability, ReminderDelivery, InvitationMail, CalendarParticipants, SyncStore, CalendarSync, CalendarConnections, GoogleCalendar, MicrosoftCalendar],
})
export class CalendarModule {}
