import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { IntegrationsModule } from "../integrations/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { CaptureSourcesController } from "./controller.js";
import { CaptureSources } from "./sources.js";

/** Acquisition: lead capture sources, their mappings and, with processing, the submissions they create. */
@Module({
  imports: [AuthModule, TenancyModule, IntegrationsModule],
  controllers: [CaptureSourcesController],
  providers: [CaptureSources],
})
export class AcquisitionModule {}
