import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { EngagementModule } from "../engagement/module.js";
import { NotificationsModule } from "../notifications/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { Availability } from "./availability.js";
import { CalendarController } from "./controller.js";
import { InvitationMail } from "./invitation-mail.js";
import { Meetings } from "./meetings.js";
import { CalendarParticipants } from "./participants.js";
import { ReminderDelivery } from "./reminder-delivery.js";

/** Calendar: meetings with customers, their reminders and outcomes, and each member's working hours. */
@Module({
  imports: [AuthModule, TenancyModule, EngagementModule, NotificationsModule],
  controllers: [CalendarController],
  providers: [Meetings, Availability, ReminderDelivery, InvitationMail, CalendarParticipants],
})
export class CalendarModule {}
