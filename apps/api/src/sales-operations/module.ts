import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { SalesModule } from "../sales/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { ProductsController } from "./controller.js";
import { SalesOperationsErasure } from "./erasure.js";
import { Products } from "./products.js";
import { QuoteExpiry } from "./quote-expiry.js";
import { QuoteSettings } from "./quote-numbers.js";
import { QuotesController } from "./quotes-controller.js";
import { Quotes } from "./quotes.js";

/** Sales operations: the catalog of products and services the workspace sells, and its quotes for deals. */
@Module({
  imports: [AuthModule, SalesModule, TenancyModule],
  controllers: [ProductsController, QuotesController],
  providers: [Products, Quotes, QuoteExpiry, QuoteSettings, SalesOperationsErasure],
})
export class SalesOperationsModule {}
