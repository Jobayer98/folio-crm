import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { ExportsController, ImportsController } from "./controller.js";
import { DataTransferErasure } from "./erasure.js";
import { Exports } from "./exports.js";
import { Imports } from "./imports.js";
import { ImportRunner } from "./process.js";
import { DataTransferSubjects } from "./subjects.js";

/** Data transfer: CSV imports and exports through the record owners' import and export participants. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [ImportsController, ExportsController],
  providers: [Imports, ImportRunner, Exports, DataTransferSubjects, DataTransferErasure],
})
export class DataTransferModule {}
