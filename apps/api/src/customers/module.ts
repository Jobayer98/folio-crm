import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { Companies } from "./companies.js";
import { Contacts } from "./contacts.js";
import { CompaniesController, ContactsController } from "./controller.js";
import { CustomerQueries } from "./queries.js";

/** Customers: companies and contacts. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [CompaniesController, ContactsController],
  providers: [Companies, Contacts, CustomerQueries],
  exports: [CustomerQueries],
})
export class CustomersModule {}
