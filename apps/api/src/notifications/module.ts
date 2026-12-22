import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { NotificationsController } from "./controller.js";
import { NotificationFanout } from "./fanout.js";
import { Notifications } from "./notifications.js";

/** Notifications: in-app items fanned out from other contexts' events, read and marked by their recipient. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [NotificationsController],
  providers: [Notifications, NotificationFanout],
  exports: [NotificationFanout],
})
export class NotificationsModule {}
