import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { SalesModule } from "../sales/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { ProductsController } from "./controller.js";
import { SalesOperationsErasure } from "./erasure.js";
import { SalesOperationsMerge } from "./merge.js";
import { Products } from "./products.js";
import { QuoteExpiry } from "./quote-expiry.js";
import { QuoteSettings } from "./quote-numbers.js";
import { QuotesController } from "./quotes-controller.js";
import { Quotes } from "./quotes.js";
import { TargetsController } from "./targets-controller.js";
import { Targets } from "./targets.js";

/** Sales operations: the catalog of products and services the workspace sells, its quotes for deals and its sales targets. */
@Module({
  imports: [AuthModule, SalesModule, TenancyModule],
  controllers: [ProductsController, QuotesController, TargetsController],
  providers: [Products, Quotes, QuoteExpiry, QuoteSettings, SalesOperationsErasure, SalesOperationsMerge, Targets],
})
export class SalesOperationsModule {}
