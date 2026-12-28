import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { BillingController, BillingPlansController, BillingWebhookController } from "./controller.js";
import { MoneyActions } from "./money-actions.js";
import { NoticeMail } from "./notice-mail.js";
import { Payments } from "./payments.js";
import { PlanPrices } from "./plan-prices.js";
import { BillingProvider } from "./provider.js";
import { Stripe } from "./stripe.js";
import { SubscriptionActions } from "./subscription-actions.js";
import { Subscriptions } from "./subscriptions.js";

/** Billing: which plan a workspace has, whether it is paid, and what it allows. Others ask through Platform. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [BillingController, BillingPlansController, BillingWebhookController],
  providers: [Subscriptions, Payments, NoticeMail, PlanPrices, MoneyActions, SubscriptionActions, { provide: BillingProvider, useClass: Stripe }],
  exports: [PlanPrices, MoneyActions, SubscriptionActions],
})
export class BillingModule {}
