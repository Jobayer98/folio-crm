import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";

@Module({})
class WorkerModule {}

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  await app.close();
}

bootstrap().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
