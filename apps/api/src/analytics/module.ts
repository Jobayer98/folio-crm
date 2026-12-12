import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { CustomersModule } from "../customers/module.js";
import { LeadsModule } from "../leads/module.js";
import { SalesModule } from "../sales/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { AnalyticsController } from "./controller.js";

/** Analytics: filters over the record owners' data. It owns no tables and reads only through the owners. */
@Module({
  imports: [AuthModule, TenancyModule, CustomersModule, LeadsModule, SalesModule],
  controllers: [AnalyticsController],
})
export class AnalyticsModule {}
