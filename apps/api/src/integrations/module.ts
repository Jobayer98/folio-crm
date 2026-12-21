import { Inject, Module, type OnModuleInit } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { Connections } from "./connections.js";
import { IntegrationsController } from "./controller.js";
import { IntegrationProviders, customWebhook } from "./registry.js";

/** Integrations: the provider registry and the workspace's connections to providers. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [IntegrationsController],
  providers: [IntegrationProviders, Connections],
  exports: [IntegrationProviders],
})
export class IntegrationsModule implements OnModuleInit {
  constructor(@Inject(IntegrationProviders) private readonly providers: IntegrationProviders) {}

  onModuleInit() {
    this.providers.register(customWebhook);
  }
}
