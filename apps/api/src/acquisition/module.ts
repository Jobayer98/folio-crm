import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { IntegrationsModule } from "../integrations/module.js";
import { LeadsModule } from "../leads/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { CaptureSourcesController, LeadCaptureHistoryController } from "./controller.js";
import { AttributionReports } from "./attribution.js";
import { AcquisitionErasure } from "./erasure.js";
import { FormIntake } from "./form-intake.js";
import { FormTokens } from "./form-tokens.js";
import { CaptureFormsController, PublicFormsController } from "./forms-controller.js";
import { CaptureForms } from "./forms.js";
import { CaptureSourceDefaults } from "./option-defaults.js";
import { LeadCapture } from "./processing.js";
import { CaptureSources } from "./sources.js";
import { Submissions } from "./submissions.js";

/** Acquisition: lead capture sources, their mappings, web forms, and the submissions that turn deliveries into leads. */
@Module({
  imports: [AuthModule, TenancyModule, IntegrationsModule, LeadsModule],
  controllers: [CaptureSourcesController, LeadCaptureHistoryController, CaptureFormsController, PublicFormsController],
  providers: [CaptureSources, Submissions, LeadCapture, CaptureForms, FormTokens, FormIntake, AcquisitionErasure, CaptureSourceDefaults, AttributionReports],
  exports: [AttributionReports, FormTokens],
})
export class AcquisitionModule {}
