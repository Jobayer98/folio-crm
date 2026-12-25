import { applyDecorators } from "@nestjs/common";
import { ApiQuery } from "@nestjs/swagger";
import type { Response } from "express";
import { type RateLimiter, invalid } from "../platform/public.js";

interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false; error: Parameters<typeof invalid>[0] };
}
/** What a request holds, checked; anything else is a 400 that names the fields. */
export function parse<T>(schema: Schema<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw invalid(result.error);
  return result.data;
}

export const textQuery = (name: string, maxLength = 2000) => ApiQuery({ name, required: false, schema: { type: "string", maxLength } });
export const enumQuery = (name: string, values: string[], preset?: string) => ApiQuery({ name, required: false, schema: { type: "string", enum: values, ...(preset && { default: preset }) } });
export const dayQuery = (name: string) => ApiQuery({ name, required: false, schema: { type: "string", format: "date" } });
/** Comes above the other queries of an operation: decorators run from the last to the first. */
export const pageQueries = () =>
  applyDecorators(
    ApiQuery({ name: "page", required: false, schema: { type: "integer", minimum: 1, maximum: 10000, default: 1 } }),
    ApiQuery({ name: "limit", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } }),
  );

export function sendCsv(res: Response, name: string, { csv, rows, complete }: { csv: string; rows: number; complete: boolean }): string {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.setHeader("X-Export-Rows", String(rows));
  res.setHeader("X-Export-Complete", String(complete));
  return csv;
}

/** Ten files an hour per operator, over all lists together. */
export const limitExports = (limiter: RateLimiter, res: Response, operatorId: string) =>
  limiter.limit(res, { name: "operator-export-account", key: "operator:export:account", hashed: operatorId, max: 10, windowSeconds: 3600, failClosed: true });
