import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { Companies } from "./companies.js";
import { Contacts } from "./contacts.js";
import { CompaniesController, ContactsController } from "./controller.js";

/** Customers (MOD-CUS): companies (M04-C01) and contacts (M04-C02). */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [CompaniesController, ContactsController],
  providers: [Companies, Contacts],
})
export class CustomersModule {}
