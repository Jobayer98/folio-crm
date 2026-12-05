import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyController } from "./controller.js";
import { Workspaces } from "./workspaces.js";

@Module({ imports: [AuthModule], controllers: [TenancyController], providers: [Workspaces] })
export class TenancyModule {}
