import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { Activities } from "./activities.js";
import { EngagementController } from "./controller.js";
import { Tasks } from "./tasks.js";

/** Engagement: activities, record timelines and tasks. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [EngagementController],
  providers: [Activities, Tasks],
})
export class EngagementModule {}
