import "reflect-metadata";
import { readWorkerEnv } from "@folio/config/env";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AcquisitionModule } from "./acquisition/module.js";
import { AuthModule } from "./auth/module.js";
import { AutomationModule } from "./automation/module.js";
import { BillingModule } from "./billing/module.js";
import { CommunicationModule } from "./communication/module.js";
import { webOrigin } from "./auth/public.js";
import { CustomersModule } from "./customers/module.js";
import { DataTransferModule } from "./data-transfer/module.js";
import { EngagementModule } from "./engagement/module.js";
import { IntegrationsModule } from "./integrations/module.js";
import { LeadsModule } from "./leads/module.js";
import { NotificationsModule } from "./notifications/module.js";
import { PlatformModule } from "./platform/module.js";
import { WorkerRuntime, frameworkLog, nameMetrics, nameService, startTracing, type RuntimeOptions } from "./platform/public.js";
import { SalesModule } from "./sales/module.js";
import { TenancyModule } from "./tenancy/module.js";

/**
 * The same modules as the API, without HTTP: each owner's event and job handlers run in its own code. A module that
 * registers a job or event handler must be listed here, or its work is queued and never done.
 */
@Module({
  imports: [
    PlatformModule,
    AuthModule,
    TenancyModule,
    CustomersModule,
    LeadsModule,
    SalesModule,
    EngagementModule,
    IntegrationsModule,
    AcquisitionModule,
    DataTransferModule,
    NotificationsModule,
    CommunicationModule,
    AutomationModule,
    BillingModule,
  ],
})
class WorkerModule {}

/**
 * The worker's entry point, and the only part of this package other workspaces may import. Starts the background
 * runtime and returns a handle to stop it; refuses to start with missing configuration.
 */
export async function startWorker(options: RuntimeOptions = {}) {
  readWorkerEnv(process.env);
  try {
    webOrigin(); // Emails carry links to the web app.
  } catch {
    throw new Error("WEB_ORIGIN must be the web app's https origin (http only for localhost outside production).");
  }
  nameService("worker");
  nameMetrics("worker");
  const stopTracing = await startTracing(process.env, "worker");
  const app = await NestFactory.createApplicationContext(WorkerModule, { logger: frameworkLog });
  const runtime = app.get(WorkerRuntime);
  try {
    await runtime.start(options);
  } catch (error) {
    await app.close();
    throw error;
  }
  return {
    ready: () => runtime.ready(),
    healthPort: () => runtime.healthPort(),
    /** Resolves a service by its class, for tests. */
    get: app.get.bind(app),
    enableShutdownHooks: () => app.enableShutdownHooks(),
    close: async () => {
      await app.close();
      await stopTracing();
    },
  };
}
