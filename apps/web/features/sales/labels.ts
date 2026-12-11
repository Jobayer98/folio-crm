import { ApiFailure, failureMessage } from "../tenancy/public";
import type { StageCategory } from "./api";

export const categoryLabel: Record<StageCategory, string> = { OPEN: "Open", WON: "Won", LOST: "Lost" };
export const categoryTone = { OPEN: "neutral", WON: "success", LOST: "danger" } as const;

/** A closed stage reads as its outcome and name ("Won · Signed"), or once when the stage is named after the outcome. */
export function stageLabel({ category, name }: { category: StageCategory; name: string }) {
  if (category === "OPEN") return name;
  const outcome = categoryLabel[category];
  return name.trim().toLowerCase() === outcome.toLowerCase() ? outcome : `${outcome} · ${name}`;
}

const messages: Record<string, string> = {
  VERSION_CONFLICT: "Someone changed this pipeline while you were editing. The latest stages are shown.",
  LIMIT_REACHED: "This is the limit: at most 20 active pipelines per workspace and 30 active stages per pipeline.",
  ALREADY_ARCHIVED: "This was already archived. The latest stages are shown.",
  NOT_ARCHIVED: "This is not archived any more. The latest stages are shown.",
};

/** A Sales failure in words: the server's own message where it explains the rule, otherwise the shared message. */
export function salesFailure(error: unknown): { message: string; requestId?: string | undefined } | null {
  if (!error) return null;
  if (error instanceof ApiFailure) {
    if (error.code === "DUPLICATE_NAME") return { message: "An active pipeline or stage already uses this name. Choose another.", requestId: error.requestId };
    if (error.code === "LAST_STAGE_OF_CATEGORY") {
      return { message: "A pipeline needs at least one Open, one Won and one Lost stage. Add another stage of this kind first.", requestId: error.requestId };
    }
    return { message: messages[error.code] ?? error.message, requestId: error.requestId };
  }
  return { message: failureMessage(error) };
}

const formatters = new Map<string, Intl.NumberFormat>();
/**
 * An amount in the workspace currency with locale formatting. Decimal strings are formatted as strings, so
 * 9999999999999999.99 keeps every digit (a JavaScript number would round it).
 */
export function formatMoney(amount: string | number, currency: string): string {
  try {
    let format = formatters.get(currency);
    if (!format) {
      format = new Intl.NumberFormat(undefined, { style: "currency", currency });
      formatters.set(currency, format);
    }
    return (format.format as (value: string | number) => string)(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

const dealMessages: Record<string, string> = {
  VERSION_CONFLICT: "Someone else changed this deal. Your changes were not saved. The latest version is shown.",
  DEAL_CLOSED: "This deal is closed. Reopen it first. The latest version is shown.",
  DEAL_NOT_CLOSED: "This deal is already open. The latest version is shown.",
  DEAL_ARCHIVED: "This deal is archived. Restore it first.",
  STAGE_NOT_OPEN: "Choose an Open stage.",
  STAGE_ARCHIVED: "This stage or its pipeline was archived meanwhile. Choose another stage.",
  STAGE_NOT_IN_PIPELINE: "This stage is not in the chosen pipeline. Choose the stage again.",
  COMPANY_ARCHIVED: "This company is archived. Restore it or choose another one.",
  CONTACT_ARCHIVED: "This contact is archived. Restore it or choose another one.",
  ALREADY_ARCHIVED: "This deal was already archived. The latest version is shown.",
  NOT_ARCHIVED: "This deal is not archived any more. The latest version is shown.",
};

/** A deal failure in words: a Sales explanation where the rule needs one, otherwise the server's or shared message. */
export function dealFailure(error: unknown): { message: string; requestId?: string | undefined; stale: boolean } | null {
  if (!error) return null;
  if (error instanceof ApiFailure) {
    return { message: dealMessages[error.code] ?? error.message, requestId: error.requestId, stale: error.status === 409 };
  }
  return { message: failureMessage(error), stale: false };
}

export const dealStateLabel = { open: "Open", won: "Won", lost: "Lost" } as const;
