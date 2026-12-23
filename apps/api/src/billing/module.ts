import { Module } from "@nestjs/common";
import { TenancyModule } from "../tenancy/module.js";
import { Subscriptions } from "./subscriptions.js";

/** Billing: which plan a workspace has, whether it is paid, and what it allows. Others ask through Platform. */
@Module({ imports: [TenancyModule], providers: [Subscriptions] })
export class BillingModule {}
