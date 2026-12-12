import { HttpException } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { errorReference } from "./request-context.js";

/** Standard error envelope. `requestId` equals the response's X-Request-Id. */
export function apiError(status: number, code: string, message: string, details?: Record<string, string>, cause?: unknown) {
  return new HttpException({ error: { code, message, requestId: errorReference(), details } }, status, cause === undefined ? {} : { cause });
}
/** `cause` is for logs and failure records only; it never reaches the response. */
export const unavailable = (cause?: unknown) => apiError(503, "UNAVAILABLE", "Service temporarily unavailable.", undefined, cause);
export const notFound = () => apiError(404, "NOT_FOUND", "Not found.");

export class ApiErrorDetail {
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) message!: string;
  @ApiProperty({ type: String, format: "uuid" }) requestId!: string;
  @ApiPropertyOptional({ type: "object", additionalProperties: { type: "string" } })
  details?: Record<string, string>;
}
export class ApiError {
  @ApiProperty({ type: ApiErrorDetail }) error!: ApiErrorDetail;
}
