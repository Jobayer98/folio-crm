import { Module } from "@nestjs/common";
import { AcquisitionModule } from "../acquisition/module.js";
import { AuthModule } from "../auth/module.js";
import { CommunicationModule } from "../communication/module.js";
import { CustomersModule } from "../customers/module.js";
import { EngagementModule } from "../engagement/module.js";
import { LeadsModule } from "../leads/module.js";
import { SalesModule } from "../sales/module.js";
import { SupportModule } from "../support/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { AnalyticsController } from "./controller.js";
import { TeamReportExport } from "./export.js";
import { ReportsController } from "./reports-controller.js";
import { TeamReports } from "./team-report.js";

/** Analytics: filters, search and reports over the record owners' data. It owns no tables and reads only through the owners. */
@Module({
  imports: [AuthModule, TenancyModule, CustomersModule, LeadsModule, SalesModule, EngagementModule, CommunicationModule, AcquisitionModule, SupportModule],
  controllers: [AnalyticsController, ReportsController],
  providers: [TeamReports, TeamReportExport],
})
export class AnalyticsModule {}
