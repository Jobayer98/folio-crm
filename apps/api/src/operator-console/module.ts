import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { BillingModule } from "../billing/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { AccessRequestsController } from "./access-controller.js";
import { AccessScopes } from "./access-scopes.js";
import { OperatorGuard } from "./access.js";
import { OperatorAccount } from "./account.js";
import { OperatorAudit } from "./audit.js";
import { AdministratorsController } from "./administrators-controller.js";
import { AnnouncementsController } from "./announcements-controller.js";
import { Announcements } from "./announcements.js";
import { AuthenticatorKeys } from "./authenticator-keys.js";
import { BackgroundJobs } from "./background-jobs.js";
import { BillingRecordsController } from "./billing-controller.js";
import { BillingRecords } from "./billing.js";
import { BusinessesController } from "./businesses-controller.js";
import { Businesses } from "./businesses.js";
import { OperatorConsoleController } from "./controller.js";
import { CouponsController } from "./coupons-controller.js";
import { Coupons } from "./coupons.js";
import { Deliveries } from "./deliveries.js";
import { EmailTemplatesController } from "./email-templates-controller.js";
import { EmailTemplates } from "./email-templates.js";
import { FeaturesController } from "./features-controller.js";
import { Flags } from "./flags.js";
import { SystemHealth } from "./health.js";
import { OperatorLog } from "./log.js";
import { OperatorMail } from "./mail.js";
import { MemberAccess, MemberAccessController } from "./member-access.js";
import { MemberAnnouncements, MemberAnnouncementsController } from "./member-announcements.js";
import { MemberSupport, MemberSupportController } from "./member-support.js";
import { Modules } from "./modules.js";
import { Notices } from "./notices.js";
import { Operators } from "./operators.js";
import { OperationsController } from "./operations-controller.js";
import { OverviewController } from "./overview-controller.js";
import { Overview } from "./overview.js";
import { PlansController } from "./plans-controller.js";
import { Plans } from "./plans.js";
import { ProvidersController } from "./providers-controller.js";
import { Providers } from "./providers.js";
import { OperatorPurge } from "./purge.js";
import { OperatorRoles } from "./roles.js";
import { SettingsController } from "./settings-controller.js";
import { Settings } from "./settings.js";
import { SignIn } from "./sign-in.js";
import { BusinessStatistics } from "./statistics.js";
import { SubscriptionsController } from "./subscriptions-controller.js";
import { SubscriptionRecords } from "./subscriptions.js";
import { SubscriptionStatistics } from "./subscription-statistics.js";
import { SupportAccessRequests } from "./support-access.js";
import { TicketsController } from "./tickets-controller.js";
import { Tickets } from "./tickets.js";
import { UsersController } from "./users-controller.js";
import { Users } from "./users.js";

/** The operator console: Folio's own staff. It stands above every other module and none of them calls it. */
@Module({
  imports: [AuthModule, TenancyModule, BillingModule],
  controllers: [OperatorConsoleController, AdministratorsController, OperationsController, BusinessesController, UsersController, OverviewController, PlansController, CouponsController, BillingRecordsController, SubscriptionsController, FeaturesController, ProvidersController, EmailTemplatesController, AnnouncementsController, MemberAnnouncementsController, TicketsController, MemberSupportController, AccessRequestsController, MemberAccessController, SettingsController],
  providers: [SignIn, OperatorAccount, OperatorGuard, OperatorLog, OperatorAudit, Operators, OperatorRoles, AuthenticatorKeys, OperatorMail, OperatorPurge, SystemHealth, BackgroundJobs, Deliveries, Businesses, BusinessStatistics, Users, Overview, Notices, SubscriptionStatistics, Plans, Coupons, BillingRecords, SubscriptionRecords, Modules, Flags, Providers, EmailTemplates, Announcements, MemberAnnouncements, Tickets, MemberSupport, AccessScopes, SupportAccessRequests, MemberAccess, Settings],
})
export class OperatorConsoleModule {}
