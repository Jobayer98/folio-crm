import "reflect-metadata";
import { Module } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { HealthModule } from "./health/module.js";
import { AuthModule } from "./auth/module.js";
import { json, type ErrorRequestHandler, type RequestHandler } from "express";
import { randomUUID } from "node:crypto";

@Module({
  imports: [HealthModule, AuthModule],
})
class ApiModule {}

export async function createApp() {
  const app = await NestFactory.create(ApiModule);
  const privateResponse: RequestHandler = (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  };
  const invalidJson: ErrorRequestHandler = (error, _req, res, _next) => {
    const large = error.type === "entity.too.large";
    res.status(large ? 413 : 400).json({
      error: {
        code: large ? "PAYLOAD_TOO_LARGE" : "INVALID_INPUT",
        message: "Invalid request body.",
        requestId: randomUUID(),
      },
    });
  };
  app.use("/api/v1/auth", privateResponse, json({ limit: "256kb" }), invalidJson);
  return app;
}

export function openapi(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle("Folio CRM API")
    .setVersion("1.0.0")
    .addServer("/")
    .addTag("health", "Public API liveness and readiness probes.")
    .addTag("auth", "Public account registration and email verification.")
    .addCookieAuth(
      "folio_csrf",
      { type: "apiKey", in: "cookie", description: "Local CSRF cookie. HTTPS uses __Host-folio_csrf." },
      "csrfCookie",
    )
    .addCookieAuth("folio_access", { type: "apiKey", in: "cookie" }, "accessCookie")
    .addCookieAuth("folio_refresh", { type: "apiKey", in: "cookie" }, "refreshCookie")
    .build();
  const document = SwaggerModule.createDocument(app, config);
  for (const name of ["RegisterInput", "VerifyInput", "LoginInput", "ForgotPasswordInput", "ResetPasswordInput", "SessionCommand"]) {
    const schema = document.components?.schemas?.[name];
    if (schema && !("$ref" in schema)) schema.additionalProperties = false;
  }
  return { ...document, security: [] };
}
