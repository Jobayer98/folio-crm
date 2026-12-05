import { randomUUID } from "node:crypto";
import { HttpException } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

/** Standard error envelope (API contracts: Responses). The request ID becomes the X-Request-Id value in M03-C03. */
export function apiError(status: number, code: string, message: string, details?: Record<string, string>) {
  return new HttpException({ error: { code, message, requestId: randomUUID(), details } }, status);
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
