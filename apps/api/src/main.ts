import "reflect-metadata";
import { readRuntimeEnv } from "@folio/config/env";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";

@Module({})
class ApiModule {}

async function bootstrap() {
  readRuntimeEnv(process.env);
  const app = await NestFactory.create(ApiModule);
  app.enableShutdownHooks();
  await app.listen(3001, "127.0.0.1");
}

bootstrap().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
