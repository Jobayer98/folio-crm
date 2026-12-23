import type { QuoteStatus } from "@folio/contracts/sales-operations";
import { formatDay } from "../engagement/public";
import { ApiFailure, failureMessage, failureReference } from "../tenancy/public";
import type { QuoteLine } from "./api";

export const quoteStatus: Record<QuoteStatus, { label: string; tone: "neutral" | "info" | "success" | "danger" | "warning" }> = {
  DRAFT: { label: "Draft", tone: "neutral" },
  SENT: { label: "Sent", tone: "info" },
  ACCEPTED: { label: "Accepted", tone: "success" },
  DECLINED: { label: "Declined", tone: "danger" },
  EXPIRED: { label: "Expired", tone: "warning" },
  SUPERSEDED: { label: "Replaced", tone: "neutral" },
};

/** A calendar day (`YYYY-MM-DD`), the same for every viewer. */
export const calendarDay = (day: string) => formatDay(`${day}T00:00:00Z`, "UTC");

/** A stored decimal without the zeros that only fill its scale: "2000.000" is "2000". */
export const plainNumber = (value: string) => (value.includes(".") ? value.replace(/\.?0+$/, "") : value);
const grouped = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
/** "2,000 box", or the number alone for a line without a unit. */
export const quantityText = ({ quantity, unit }: Pick<QuoteLine, "quantity" | "unit">) => [grouped.format(Number(quantity)), unit].filter(Boolean).join(" ");

const messages: Record<string, string> = {
  VERSION_CONFLICT: "Someone else changed this quote, so nothing was saved. Close this window to see the latest version.",
  QUOTE_NOT_DRAFT: "This quote was sent meanwhile and can no longer be changed. Revise it to make a new version.",
  QUOTE_NOT_SENT: "This quote is no longer with the customer: someone recorded an answer or sent a newer version.",
  QUOTE_EMPTY: "Add at least one line before you send this quote.",
  QUOTE_EXPIRED: "This quote has expired. Create a new quote for the customer.",
  QUOTE_ALREADY_ACCEPTED: "The customer has accepted an earlier version of this quote. Create a new quote instead.",
  REVISION_EXISTS: "A new version of this quote is already being written.",
  QUOTE_NOT_SHAREABLE: "This version can't be shared: a newer one replaced it. Share that one.",
  LINK_PERIOD_OVER: "The time in which this quote can be shared is over.",
  LINK_LIMIT: "This quote has as many links as it can have. Stop one, then try again.",
  PRODUCT_UNAVAILABLE: "This product is no longer offered in new quotes. Choose another one.",
  DEAL_ARCHIVED: "The deal is archived. Restore it to change its quotes.",
  DEAL_CLOSED: "The deal was closed meanwhile, so its amount can no longer change. Record the answer without setting the amount.",
  NOT_FOUND: "This quote is no longer available.",
};

/** A failed quote command in words, with its reference; null without a failure. */
export function quoteFailure(error: unknown): { message: string; requestId?: string | undefined; tone: "warning" | "danger" } | null {
  if (!error) return null;
  const detail = error instanceof ApiFailure && error.code === "INVALID_INPUT" ? Object.values(error.details)[0] : undefined;
  return {
    message: (error instanceof ApiFailure ? messages[error.code] : undefined) ?? detail ?? failureMessage(error),
    requestId: failureReference(error),
    tone: error instanceof ApiFailure && error.status < 500 ? "warning" : "danger",
  };
}
