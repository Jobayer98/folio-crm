import { createHmac, randomBytes } from "node:crypto";
import type { WebhookEvent } from "@folio/contracts/integrations";

// The decisions about outbound webhooks (BR-INT-020, BR-INT-021), apart from the database and the network.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** How long after each failure in a row an event is tried again. */
export const RETRY_DELAYS_MS: readonly number[] = [MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR, 12 * HOUR];
/** An event that fails this long pauses its webhook, and so do this many failures in a row, of whatever events. */
export const FAILING_LIMIT_MS = 24 * HOUR;
export const MAX_FAILURES = 50;

export interface FailedAttempt {
  /** Failures of this event before this one, since its first attempt or since the webhook was resumed. */
  retry: number;
  /** When the first of them happened. */
  failingSince: Date | null;
  /** The webhook's failures in a row, this one included. */
  failuresInARow: number;
}

/**
 * What follows a failed attempt. The last retry is on time for the limit, whatever its delay says, so that an address
 * that works again within the day never ends paused.
 */
export function afterFailure({ retry, failingSince, failuresInARow }: FailedAttempt, now: Date): { pause: true } | { pause: false; nextAttemptAt: Date; failingSince: Date } {
  const since = failingSince ?? now;
  const limit = since.getTime() + FAILING_LIMIT_MS;
  if (failuresInARow >= MAX_FAILURES || now.getTime() >= limit) return { pause: true };
  const delay = RETRY_DELAYS_MS[retry];
  const next = delay === undefined ? limit : Math.min(now.getTime() + delay, limit);
  return { pause: false, nextAttemptAt: new Date(next), failingSince: since };
}

/** What an answer means: null for success, or why it counts as a failure. A redirect is not followed. */
export function answerError(status: number): "REDIRECTED" | "REFUSED" | null {
  if (status >= 200 && status < 300) return null;
  return status >= 300 && status < 400 ? "REDIRECTED" : "REFUSED";
}

/** 256 random bits as the receiver stores them. The HMAC key is this text, as UTF-8. */
export const newWebhookSecret = () => `whsec_${randomBytes(32).toString("base64url")}`;

/** The `Folio-Signature` header for a body sent now: `t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">`. */
export function webhookSignature(secret: string, body: string, now: Date): string {
  const seconds = Math.floor(now.getTime() / 1000);
  return `t=${seconds},v1=${createHmac("sha256", secret).update(`${seconds}.${body}`).digest("hex")}`;
}

/** The message. `id` is the event's, the same at every attempt, so that a receiver can drop a repeat. */
export function webhookBody(message: { eventId: string; event: WebhookEvent | "webhook.test"; occurredAt: Date; data: unknown }): string {
  return JSON.stringify({ id: message.eventId, type: message.event, occurredAt: message.occurredAt.toISOString(), data: message.data });
}

/** The address without its path, which often is what gives access: for the audit log and notifications. */
export const webhookHost = (url: string) => new URL(url).host;
