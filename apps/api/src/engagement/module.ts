import { Module } from "@nestjs/common";
import { EngagementErasure } from "./erasure.js";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { Activities } from "./activities.js";
import { EngagementController } from "./controller.js";
import { OnboardingTasks } from "./onboarding.js";
import { TaskReassign } from "./reassign.js";
import { EngagementReports } from "./reports.js";
import { ReminderDelivery } from "./reminder-delivery.js";
import { Tasks } from "./tasks.js";
import { EngagementMerge } from "./merge.js";
import { TaskSubjects } from "./subjects.js";

/** Engagement: activities, record timelines, tasks and their reminders. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [EngagementController],
  exports: [Activities, Tasks, EngagementReports],
  providers: [Activities, Tasks, EngagementReports, ReminderDelivery, OnboardingTasks, TaskReassign, TaskSubjects, EngagementMerge, EngagementErasure],
})
export class EngagementModule {}
