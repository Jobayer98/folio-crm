import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyController } from "./controller.js";
import { Memberships } from "./memberships.js";
import { WorkspacePipeline } from "./pipeline.js";
import { Workspaces } from "./workspaces.js";

@Module({
  imports: [AuthModule],
  controllers: [TenancyController],
  providers: [Workspaces, Memberships, WorkspacePipeline],
  exports: [WorkspacePipeline],
})
export class TenancyModule {}
