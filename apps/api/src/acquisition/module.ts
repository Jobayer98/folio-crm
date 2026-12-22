import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { IntegrationsModule } from "../integrations/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { CaptureSourcesController, LeadCaptureHistoryController } from "./controller.js";
import { AcquisitionErasure } from "./erasure.js";
import { CaptureSourceDefaults } from "./option-defaults.js";
import { LeadCapture } from "./processing.js";
import { CaptureSources } from "./sources.js";
import { Submissions } from "./submissions.js";

/** Acquisition: lead capture sources, their mappings, and the submissions that turn deliveries into leads. */
@Module({
  imports: [AuthModule, TenancyModule, IntegrationsModule],
  controllers: [CaptureSourcesController, LeadCaptureHistoryController],
  providers: [CaptureSources, Submissions, LeadCapture, AcquisitionErasure, CaptureSourceDefaults],
})
export class AcquisitionModule {}
