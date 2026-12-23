import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { CustomersModule } from "../customers/module.js";
import { EngagementModule } from "../engagement/module.js";
import { LeadsModule } from "../leads/module.js";
import { NotificationsModule } from "../notifications/module.js";
import { SalesModule } from "../sales/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { RuleActions } from "./actions.js";
import { AutomationCatalogueController, AutomationRulesController, AutomationRunsController, RoutingRulesController } from "./controller.js";
import { RuleDryRun } from "./dry-run.js";
import { RuleDispatcher } from "./dispatcher.js";
import { RunExecutor } from "./executor.js";
import { RunHistory } from "./history.js";
import { AutomationParticipants } from "./participants.js";
import { RulePausing } from "./pausing.js";
import { RulePrincipals } from "./principals.js";
import { RoutingPolicy } from "./routing-policy.js";
import { RoutingRules } from "./routing.js";
import { AutomationRules } from "./rules.js";
import { RuleSchedules } from "./schedules.js";

/** Automation: rules that act on records, through the records' owners, when something happens; and who gets new leads. */
@Module({
  imports: [AuthModule, TenancyModule, CustomersModule, LeadsModule, SalesModule, EngagementModule, NotificationsModule],
  controllers: [AutomationRulesController, AutomationRunsController, AutomationCatalogueController, RoutingRulesController],
  providers: [AutomationRules, RuleDispatcher, RuleSchedules, RunExecutor, RunHistory, RuleDryRun, RuleActions, RulePrincipals, RulePausing, AutomationParticipants, RoutingRules, RoutingPolicy],
})
export class AutomationModule {}
