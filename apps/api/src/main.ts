import "reflect-metadata";
import { readApiHost, readApiPort, readRuntimeEnv, readTrustedProxies } from "@folio/config/env";
import { SwaggerModule } from "@nestjs/swagger";
import { createApp, openapi } from "./app.js";

async function bootstrap() {
  readRuntimeEnv(process.env);
  readTrustedProxies(process.env);
  const app = await createApp();
  if (process.env.NODE_ENV === "development") {
    SwaggerModule.setup("api/docs", app, openapi(app));
  }
  app.enableShutdownHooks();
  await app.listen(readApiPort(process.env), readApiHost(process.env));
  console.log(`API listening at ${await app.getUrl()}`);
}

bootstrap().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
