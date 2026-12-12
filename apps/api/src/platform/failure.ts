import { HttpException } from "@nestjs/common";

/** A short code for a failure record or a log line: never a message, which could carry data. */
export function failureCode(error: unknown): string {
  for (let current = error; current && typeof current === "object"; current = (current as { cause?: unknown }).cause) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[A-Za-z0-9_]{1,60}$/.test(code)) return code.toUpperCase();
  }
  if (error instanceof HttpException) {
    const body = error.getResponse();
    const code = typeof body === "object" ? (body as { error?: { code?: unknown } }).error?.code : undefined;
    if (typeof code === "string") return code;
  }
  // Most error classes keep the name "Error"; their own class name says more.
  const name = error instanceof Error ? (error.name === "Error" ? error.constructor.name : error.name) : "";
  return /^[A-Za-z]{1,60}$/.test(name) ? name : "UNKNOWN";
}
