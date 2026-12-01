import "reflect-metadata";
import { Module } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { HealthController, Readiness } from "./health.js";

@Module({ controllers: [HealthController], providers: [Readiness] })
class ApiModule {}

export async function createApp() {
  return NestFactory.create(ApiModule);
}

export function openapi(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle("Folio CRM API")
    .setVersion("1.0.0")
    .addServer("/")
    .addTag("health", "Public API liveness and readiness probes.")
    .build();
  return { ...SwaggerModule.createDocument(app, config), security: [] };
}
