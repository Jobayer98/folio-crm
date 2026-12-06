import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { Companies } from "./companies.js";
import { CompaniesController } from "./controller.js";

/** Customers (MOD-CUS): companies from M04-C01; contacts arrive in M04-C02. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [CompaniesController],
  providers: [Companies],
})
export class CustomersModule {}
