import "reflect-metadata";
import { readErasureLedgerFile, readWorkerEnv } from "@folio/config/env";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AcquisitionModule } from "./acquisition/module.js";
import { AnalyticsModule } from "./analytics/module.js";
import { AuthModule } from "./auth/module.js";
import { AutomationModule } from "./automation/module.js";
import { BillingModule } from "./billing/module.js";
import { CalendarModule } from "./calendar/module.js";
import { SalesOperationsModule } from "./sales-operations/module.js";
import { CommunicationModule } from "./communication/module.js";
import { webOrigin } from "./auth/public.js";
import { CustomersModule } from "./customers/module.js";
import { DataTransferModule } from "./data-transfer/module.js";
import { EngagementModule } from "./engagement/module.js";
import { FilesModule } from "./files/module.js";
import { IntegrationsModule } from "./integrations/module.js";
import { LeadsModule } from "./leads/module.js";
import { NotificationsModule } from "./notifications/module.js";
import { OperatorConsoleModule } from "./operator-console/module.js";
import { PlatformModule } from "./platform/module.js";
import { PublicApiModule } from "./public-api/module.js";
import { WorkerRuntime, WorkspaceErasure, frameworkLog, nameMetrics, nameService, readErasureRecords, startTracing, type RuntimeOptions } from "./platform/public.js";
import { SalesModule } from "./sales/module.js";
import { SupportModule } from "./support/module.js";
import { MarketingModule } from "./marketing/module.js";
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
    // Produces the team report export.
    AnalyticsModule,
    IntegrationsModule,
    AcquisitionModule,
    DataTransferModule,
    PublicApiModule,
    NotificationsModule,
    CommunicationModule,
    AutomationModule,
    BillingModule,
    FilesModule,
    SalesOperationsModule,
    CalendarModule,
    SupportModule,
    MarketingModule,
    OperatorConsoleModule,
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

/**
 * After a restored database backup and before anything takes requests: erases again every workspace that the file
 * outside the database lists. Repeating it changes nothing. Returns how many are listed; throws when one could not be
 * erased or the file cannot be read, and then the restored system must not start.
 */
export async function reapplyErasures(): Promise<number> {
  readWorkerEnv(process.env);
  const file = readErasureLedgerFile(process.env);
  if (!file) throw new Error("ERASURE_LEDGER_FILE must be set.");
  nameService("worker");
  const records = await readErasureRecords(file);
  const app = await NestFactory.createApplicationContext(WorkerModule, { logger: frameworkLog });
  try {
    for (const record of records) await app.get(WorkspaceErasure).reapply(record);
  } finally {
    await app.close();
  }
  return records.length;
}
