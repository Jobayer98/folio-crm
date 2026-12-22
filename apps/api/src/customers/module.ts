import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { Companies } from "./companies.js";
import { Contacts } from "./contacts.js";
import { CompaniesController, ContactsController } from "./controller.js";
import { CustomerQueries } from "./queries.js";
import { CustomerTagUsage } from "./tag-usage.js";

/** Customers: companies and contacts. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [CompaniesController, ContactsController],
  providers: [Companies, Contacts, CustomerQueries, CustomerTagUsage],
  exports: [CustomerQueries],
})
export class CustomersModule {}
