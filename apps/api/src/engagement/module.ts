import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { Activities } from "./activities.js";
import { EngagementController } from "./controller.js";

/** Engagement: activities and record timelines. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [EngagementController],
  providers: [Activities],
})
export class EngagementModule {}
