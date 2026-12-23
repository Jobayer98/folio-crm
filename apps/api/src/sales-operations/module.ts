import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { ProductsController } from "./controller.js";
import { SalesOperationsErasure } from "./erasure.js";
import { Products } from "./products.js";

/** Sales operations: the catalog of products and services the workspace sells. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [ProductsController],
  providers: [Products, SalesOperationsErasure],
})
export class SalesOperationsModule {}
