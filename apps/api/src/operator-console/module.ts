import { Module } from "@nestjs/common";
import { OperatorGuard } from "./access.js";
import { OperatorAccount } from "./account.js";
import { OperatorAudit } from "./audit.js";
import { AdministratorsController } from "./administrators-controller.js";
import { AuthenticatorKeys } from "./authenticator-keys.js";
import { BackgroundJobs } from "./background-jobs.js";
import { BusinessesController } from "./businesses-controller.js";
import { Businesses } from "./businesses.js";
import { OperatorConsoleController } from "./controller.js";
import { Deliveries } from "./deliveries.js";
import { SystemHealth } from "./health.js";
import { OperatorLog } from "./log.js";
import { OperatorMail } from "./mail.js";
import { Notices } from "./notices.js";
import { Operators } from "./operators.js";
import { OperationsController } from "./operations-controller.js";
import { OverviewController } from "./overview-controller.js";
import { Overview } from "./overview.js";
import { OperatorPurge } from "./purge.js";
import { OperatorRoles } from "./roles.js";
import { SignIn } from "./sign-in.js";
import { BusinessStatistics } from "./statistics.js";
import { SubscriptionStatistics } from "./subscription-statistics.js";
import { UsersController } from "./users-controller.js";
import { Users } from "./users.js";

/** The operator console: Folio's own staff. It stands above every other module and none of them calls it. */
@Module({
  controllers: [OperatorConsoleController, AdministratorsController, OperationsController, BusinessesController, UsersController, OverviewController],
  providers: [SignIn, OperatorAccount, OperatorGuard, OperatorLog, OperatorAudit, Operators, OperatorRoles, AuthenticatorKeys, OperatorMail, OperatorPurge, SystemHealth, BackgroundJobs, Deliveries, Businesses, BusinessStatistics, Users, Overview, Notices, SubscriptionStatistics],
})
export class OperatorConsoleModule {}
