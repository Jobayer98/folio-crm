import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { PipelinesController } from "./controller.js";
import { DealsController } from "./deals-controller.js";
import { Deals } from "./deals.js";
import { Pipelines } from "./pipelines.js";

/** Sales (MOD-SAL): pipelines and stages (M05-C01); deals, contacts and history (M05-C02). */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [PipelinesController, DealsController],
  providers: [Pipelines, Deals],
})
export class SalesModule {}
