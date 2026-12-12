import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { Activities } from "./activities.js";
import { EngagementController } from "./controller.js";
import { OnboardingTasks } from "./onboarding.js";
import { ReminderDelivery } from "./reminder-delivery.js";
import { Tasks } from "./tasks.js";

/** Engagement: activities, record timelines, tasks and their reminders. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [EngagementController],
  providers: [Activities, Tasks, ReminderDelivery, OnboardingTasks],
})
export class EngagementModule {}
