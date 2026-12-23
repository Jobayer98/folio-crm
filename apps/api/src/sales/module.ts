import { Module } from "@nestjs/common";
import { SalesErasure } from "./erasure.js";
import { AuthModule } from "../auth/module.js";
import { CustomizationModule } from "../customization/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { PipelinesController } from "./controller.js";
import { DealsController } from "./deals-controller.js";
import { Deals } from "./deals.js";
import { Pipelines } from "./pipelines.js";
import { SalesQueries } from "./queries.js";
import { SalesReports } from "./reports.js";
import { DealExport } from "./export.js";
import { DealReassign } from "./reassign.js";
import { DealShares } from "./shares.js";
import { DealListViews } from "./list-views.js";
import { DealTagUsage } from "./tag-usage.js";
import { SalesMerge } from "./merge.js";
import { DealSubjects } from "./subjects.js";

/** Sales: pipelines and stages; deals, contacts and history. */
@Module({
  imports: [AuthModule, CustomizationModule, TenancyModule],
  controllers: [PipelinesController, DealsController],
  providers: [Pipelines, Deals, SalesQueries, SalesReports, DealTagUsage, DealListViews, DealExport, DealReassign, DealShares, DealSubjects, SalesMerge, SalesErasure],
  exports: [SalesQueries, SalesReports, Deals],
})
export class SalesModule {}
