import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { ImportsController } from "./controller.js";
import { DataTransferErasure } from "./erasure.js";
import { Imports } from "./imports.js";
import { ImportRunner } from "./process.js";

/** Data transfer: CSV imports through the record owners' import participants. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [ImportsController],
  providers: [Imports, ImportRunner, DataTransferErasure],
})
export class DataTransferModule {}
