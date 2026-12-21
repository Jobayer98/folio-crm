import { Inject, Module, type OnModuleInit } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { Connections } from "./connections.js";
import { IntegrationsController, OAuthCallbackController, ProviderIntakeController, WebhookIntakeController } from "./controller.js";
import { Credentials } from "./credentials.js";
import { Deliveries } from "./deliveries.js";
import { Disconnections } from "./disconnect.js";
import { OAuthConnections } from "./oauth.js";
import { ConnectionPrincipals } from "./principals.js";
import { AccessTokens } from "./tokens.js";
import { Webhooks } from "./webhooks.js";
import { IntegrationProviders, customWebhook } from "./registry.js";

/** Integrations: the provider registry and the workspace's connections to providers. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [IntegrationsController, OAuthCallbackController, WebhookIntakeController, ProviderIntakeController],
  providers: [IntegrationProviders, Connections, Credentials, Deliveries, Webhooks, OAuthConnections, AccessTokens, Disconnections, ConnectionPrincipals],
  exports: [IntegrationProviders, Deliveries, AccessTokens, ConnectionPrincipals],
})
export class IntegrationsModule implements OnModuleInit {
  constructor(@Inject(IntegrationProviders) private readonly providers: IntegrationProviders) {}

  onModuleInit() {
    this.providers.register(customWebhook);
  }
}
