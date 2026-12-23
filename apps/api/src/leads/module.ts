import { Module } from "@nestjs/common";
import { LeadsErasure } from "./erasure.js";
import { AuthModule } from "../auth/module.js";
import { CustomizationModule } from "../customization/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { LeadsController } from "./controller.js";
import { Leads } from "./leads.js";
import { LeadQueries } from "./queries.js";
import { LeadReports } from "./reports.js";
import { LeadListViews } from "./list-views.js";
import { ScoringController } from "./scoring-controller.js";
import { LeadScoring } from "./scoring.js";
import { LeadExport } from "./export.js";
import { LeadReassign } from "./reassign.js";
import { LeadShares } from "./shares.js";
import { LeadImport } from "./import.js";
import { LeadTagUsage } from "./tag-usage.js";
import { LeadMerge } from "./merge.js";
import { LeadRouting } from "./routing.js";
import { LeadSubjects } from "./subjects.js";

/** Leads: capture, assignment, status changes, archive and conversion. */
@Module({
  imports: [AuthModule, CustomizationModule, TenancyModule],
  controllers: [LeadsController, ScoringController],
  providers: [Leads, LeadQueries, LeadReports, LeadTagUsage, LeadListViews, LeadImport, LeadExport, LeadReassign, LeadShares, LeadSubjects, LeadMerge, LeadScoring, LeadRouting, LeadsErasure],
  exports: [LeadQueries, LeadReports, LeadRouting, Leads],
})
export class LeadsModule {}
