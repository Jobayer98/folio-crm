import { applyDecorators } from "@nestjs/common";
import { ApiHeader, ApiParam, ApiResponse, ApiSecurity } from "@nestjs/swagger";
import type { Request } from "express";
import { ApiError, apiError } from "./errors.js";

// Controller helpers shared by every workspace context (Tenancy, Customers, ...): input failures in the standard
// envelope and the Swagger decorations that the migration bridge compares with docs/openapi (pnpm api:check).

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ValidationFailure {
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; code: string; message: string }>;
}

/** A Zod failure as 400 INVALID_INPUT with one message per top-level field. */
export function invalid(error: ValidationFailure) {
  const details = Object.fromEntries(
    error.issues.map((issue) => [
      String(issue.path[0] ?? "body"),
      issue.code === "unrecognized_keys" ? "Unexpected fields." : issue.message,
    ]),
  );
  return apiError(400, "INVALID_INPUT", "Check the details and try again.", details);
}

export function noQuery(req: Request) {
  if (Object.keys(req.query).length) throw apiError(400, "INVALID_INPUT", "Unexpected query parameters.");
}

/** Commands without a body accept none: an empty body or `{}` only. */
export function noBody(req: Request) {
  const body: unknown = req.body;
  if (body !== undefined && (typeof body !== "object" || body === null || Object.keys(body).length > 0)) {
    throw apiError(400, "INVALID_INPUT", "This request takes no body.");
  }
}

/** A path ID, lowercased, or 400 for anything that is not a UUID. */
export function pathId(req: Request, name: string, label: string): string {
  const value = req.params[name];
  if (typeof value !== "string" || !uuid.test(value)) throw apiError(400, "INVALID_INPUT", `Invalid ${label} ID.`);
  return value.toLowerCase();
}

/** Error responses by status, all in the standard envelope. */
export const errors = (...statuses: number[]) =>
  applyDecorators(...statuses.map((status) => ApiResponse({ status, type: ApiError })));

export const readOperation = () => ApiSecurity("accessCookie");

const browserHeaders = () =>
  applyDecorators(
    ApiHeader({ name: "Origin", required: true, description: "Configured web origin." }),
    ApiHeader({ name: "X-CSRF-Token", required: true, description: "Token returned by GET /auth/csrf." }),
  );

export const commandOperation = () => applyDecorators(ApiSecurity({ csrfCookie: [], accessCookie: [] }), browserHeaders());

/** A browser command that needs no session: Origin and CSRF proof only. */
export const publicCommandOperation = () => applyDecorators(ApiSecurity({ csrfCookie: [] }), browserHeaders());

/** A browser command that answers with or without a session. */
export const optionalSessionOperation = () =>
  applyDecorators(ApiSecurity({ csrfCookie: [], accessCookie: [] }), ApiSecurity({ csrfCookie: [] }), browserHeaders());

export const uuidParam = (name: string) => ApiParam({ name, required: true, schema: { type: "string", format: "uuid" } });
