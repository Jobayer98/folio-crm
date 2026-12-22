import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { PipelinesController } from "./controller.js";
import { DealsController } from "./deals-controller.js";
import { Deals } from "./deals.js";
import { Pipelines } from "./pipelines.js";
import { SalesQueries } from "./queries.js";
import { SalesReports } from "./reports.js";
import { DealTagUsage } from "./tag-usage.js";

/** Sales: pipelines and stages; deals, contacts and history. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [PipelinesController, DealsController],
  providers: [Pipelines, Deals, SalesQueries, SalesReports, DealTagUsage],
  exports: [SalesQueries, SalesReports],
})
export class SalesModule {}
