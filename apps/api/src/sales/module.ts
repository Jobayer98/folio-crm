import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { PipelinesController } from "./controller.js";
import { Pipelines } from "./pipelines.js";

/** Sales (MOD-SAL): pipelines and stages (M05-C01); deals arrive in M05-C02. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [PipelinesController],
  providers: [Pipelines],
})
export class SalesModule {}
