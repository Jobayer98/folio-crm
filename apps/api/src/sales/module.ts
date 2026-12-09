import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { PipelinesController } from "./controller.js";
import { DealsController } from "./deals-controller.js";
import { Deals } from "./deals.js";
import { Pipelines } from "./pipelines.js";

/** Sales: pipelines and stages; deals, contacts and history. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [PipelinesController, DealsController],
  providers: [Pipelines, Deals],
})
export class SalesModule {}
