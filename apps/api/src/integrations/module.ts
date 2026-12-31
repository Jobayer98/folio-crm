import { Inject, Module, type OnModuleInit } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { ApiKeys } from "./api-keys.js";
import { Connections } from "./connections.js";
import { ApiKeysController, IntegrationsController, OAuthCallbackController, ProviderIntakeController, WebhookIntakeController } from "./controller.js";
import { Credentials } from "./credentials.js";
import { Deliveries } from "./deliveries.js";
import { Disconnections } from "./disconnect.js";
import { IntegrationsErasure } from "./erasure.js";
import { ConnectionHealth } from "./health.js";
import { DeliveryHistory } from "./history.js";
import { SyncRuns } from "./sync-runs.js";
import { OAuthConnections } from "./oauth.js";
import { ConnectionPrincipals } from "./principals.js";
import { AccessTokens } from "./tokens.js";
import { Webhooks } from "./webhooks.js";
import { WebhookSubscriptionsController } from "./webhooks-controller.js";
import { WebhookDeliveries } from "./webhook-deliveries.js";
import { WebhookSources } from "./webhook-sources.js";
import { WebhookSubscriptions } from "./webhook-subscriptions.js";
import { IntegrationProviders, customWebhook } from "./registry.js";
import { ConnectionSubjects } from "./subjects.js";

/** Integrations: the provider registry and the workspace's connections to providers. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [IntegrationsController, ApiKeysController, WebhookSubscriptionsController, OAuthCallbackController, WebhookIntakeController, ProviderIntakeController],
  providers: [IntegrationProviders, Connections, Credentials, Deliveries, Webhooks, OAuthConnections, AccessTokens, Disconnections, ConnectionPrincipals,
    ConnectionHealth, DeliveryHistory, SyncRuns, IntegrationsErasure, ConnectionSubjects, ApiKeys, WebhookSources, WebhookDeliveries, WebhookSubscriptions],
  exports: [IntegrationProviders, Deliveries, AccessTokens, ConnectionPrincipals, ConnectionHealth, SyncRuns, OAuthConnections, Disconnections, ApiKeys, WebhookSources],
})
export class IntegrationsModule implements OnModuleInit {
  constructor(@Inject(IntegrationProviders) private readonly providers: IntegrationProviders) {}

  onModuleInit() {
    this.providers.register(customWebhook);
  }
}
