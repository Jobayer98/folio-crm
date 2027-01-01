import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { SegmentsController } from "./controller.js";
import { MarketingErasure } from "./erasure.js";
import { Segments } from "./segments.js";

/** Marketing: segments of the workspace's contacts and leads. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [SegmentsController],
  providers: [Segments, MarketingErasure],
})
export class MarketingModule {}
