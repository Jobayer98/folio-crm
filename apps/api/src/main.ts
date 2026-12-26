import "reflect-metadata";
import { readApiHost, readApiPort, readMetricsServer, readOperatorBootstrap, readOperatorConsole, readRuntimeEnv, readSecretKeys, readTrustedProxies } from "@folio/config/env";
import { SwaggerModule } from "@nestjs/swagger";
import { createApp, openapi } from "./app.js";
import { bootstrapSuperAdmin } from "./operator-console/public.js";
import { HealthMonitor, OperatorDatabase, ServiceGauges, failureCode, log, nameMetrics, nameService, serveMetrics, servePortal, startTracing } from "./platform/public.js";

async function bootstrap() {
  readRuntimeEnv(process.env);
  readSecretKeys(process.env);
  readTrustedProxies(process.env);
  const portal = readOperatorConsole(process.env);
  const initialAdmin = readOperatorBootstrap(process.env);
  const metrics = readMetricsServer(process.env);
  nameService("api");
  nameMetrics("api");
  const stopTracing = await startTracing(process.env, "api");
  const app = await createApp();
  if (initialAdmin) {
    try {
      if (await bootstrapSuperAdmin(app.get(OperatorDatabase), initialAdmin)) log.info("First Super Admin invitation queued.");
    } catch (error) {
      log.error("First Super Admin setup failed.", { errorCode: failureCode(error) });
      await app.close();
      throw new Error("Could not set up the first Super Admin. Check OPERATOR_BOOTSTRAP_EMAIL, OPERATOR_BOOTSTRAP_NAME and the operator database role.");
    }
  }
  if (process.env.NODE_ENV === "development") {
    SwaggerModule.setup("api/docs", app, openapi(app));
  }
  app.enableShutdownHooks();
  await app.listen(readApiPort(process.env), readApiHost(process.env));
  if (portal) await servePortal(app, readApiHost(process.env), portal.port);
  const gauges = app.get(ServiceGauges);
  gauges.api();
  app.get(HealthMonitor).start("api", gauges.apiReady);
  const scraped = await serveMetrics(metrics.host, metrics.port, (error) => log.error("The metrics port could not be opened.", { errorCode: failureCode(error) }));
  app.getHttpServer().once("close", () => {
    scraped?.close();
    void stopTracing();
  });
  console.log(`API listening at ${await app.getUrl()}`);
}

bootstrap().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
