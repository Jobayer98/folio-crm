import { createHash, timingSafeEqual } from "node:crypto";
import { ProviderThrottled, ProviderUnavailable } from "../../integrations/public.js";
import { type SafeHttp, SafeHttpError, type ProviderEndpoint } from "../../platform/public.js";

/** The provider's answer to a request it could not serve as asked; the caller knows what each status means there. */
export class Refusal extends Error {
  constructor(readonly status: number) {
    super(`The calendar provider answered ${status}.`);
  }
}
/** A refusal no caller expected is a failure that may pass, not a crash. */
export const unexpected = (error: unknown) => (error instanceof Refusal ? new ProviderUnavailable(error.message) : error);

/** The JSON of an answer, or null for an empty or unreadable one. */
export function parsed<T>(body: Buffer): T | null {
  try {
    return body.length ? (JSON.parse(body.toString("utf8")) as T) : null;
  } catch {
    return null;
  }
}

/** Sends through the safe HTTP client and names its failures as the integration ports do. */
export async function send(http: SafeHttp, endpoint: ProviderEndpoint, request: Parameters<SafeHttp["request"]>[1]) {
  try {
    return await http.request(endpoint, request);
  } catch (error) {
    if (!(error instanceof SafeHttpError)) throw error;
    throw error.code === "THROTTLED" ? new ProviderThrottled("Paused by the rate limit.") : new ProviderUnavailable(error.code);
  }
}

export const form = (values: Record<string, string>) => ({
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(values).toString(),
});

const digest = (value: Buffer | string) => createHash("sha256").update(value).digest();
/** Compares in constant time; hashing first hides even the length. */
export const sameSecret = (given: Buffer | string, expected: Buffer | string) => timingSafeEqual(digest(given), digest(expected));
