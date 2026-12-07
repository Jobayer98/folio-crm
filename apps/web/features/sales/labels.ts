import { ApiFailure, failureMessage } from "../tenancy/public";
import type { StageCategory } from "./api";

export const categoryLabel: Record<StageCategory, string> = { OPEN: "Open", WON: "Won", LOST: "Lost" };
export const categoryTone = { OPEN: "neutral", WON: "success", LOST: "danger" } as const;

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
