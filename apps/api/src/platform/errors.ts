import { HttpException } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { errorReference } from "./request-context.js";

/** Standard error envelope (API contracts: Responses). `requestId` equals the response's X-Request-Id (AC-PLT-013). */
export function apiError(status: number, code: string, message: string, details?: Record<string, string>) {
  return new HttpException({ error: { code, message, requestId: errorReference(), details } }, status);
}
export const unavailable = () => apiError(503, "UNAVAILABLE", "Service temporarily unavailable.");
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
