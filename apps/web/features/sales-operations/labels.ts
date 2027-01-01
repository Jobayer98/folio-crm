import type { ListShape } from "../../components/shared/skeletons";
import { ApiFailure, failureMessage, failureReference } from "../tenancy/public";

/** The products list as its loading placeholder draws it. */
export const productList: ListShape = {
  title: "Products and services",
  description: "What you sell and its price for one unit, without tax.",
  search: "Search name or SKU",
  filters: [],
  plain: true,
  table: {
    foot: "pages",
    columns: [{ label: "Name", cell: "titleAndDetail", sorted: "asc" }, { label: "SKU" }, { label: "Unit" }, { label: "Price", cell: "amount" }],
    actions: true,
  },
};

const messages: Record<string, string> = {
  VERSION_CONFLICT: "Someone else changed this product, so nothing was saved. Close this window to see the latest version.",
  ALREADY_ARCHIVED: "This product was already archived. Close this window to see the latest list.",
  NOT_ARCHIVED: "This product is not archived any more. Close this window to see the latest list.",
  NOT_FOUND: "This product is no longer available.",
};

/** A failed product command in words, with its reference; null without a failure. */
export function productFailure(error: unknown): { message: string; requestId?: string | undefined; tone: "warning" | "danger" } | null {
  if (!error) return null;
  const known = error instanceof ApiFailure ? messages[error.code] : undefined;
  return {
    message: known ?? failureMessage(error),
    requestId: failureReference(error),
    tone: error instanceof ApiFailure && error.status < 500 ? "warning" : "danger",
  };
}
