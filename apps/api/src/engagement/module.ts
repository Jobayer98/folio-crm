import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { Activities } from "./activities.js";
import { EngagementController } from "./controller.js";
import { OnboardingTasks } from "./onboarding.js";
import { TaskReassign } from "./reassign.js";
import { ReminderDelivery } from "./reminder-delivery.js";
import { Tasks } from "./tasks.js";
import { EngagementMerge } from "./merge.js";

/** Engagement: activities, record timelines, tasks and their reminders. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [EngagementController],
  providers: [Activities, Tasks, ReminderDelivery, OnboardingTasks, TaskReassign, EngagementMerge],
})
export class EngagementModule {}
