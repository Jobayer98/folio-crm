import type { MouseEvent } from "react";

/**
 * Moves to another query string of the page already shown (filters, sort, page, view, tab). Writes history directly:
 * Next keeps `useSearchParams` in step, so the screen answers at once instead of after a server round trip. Not for
 * another route.
 */
export function setUrl(href: string, mode: "push" | "replace" = "push") {
  window.history[mode === "push" ? "pushState" : "replaceState"](null, "", href);
}

/** `setUrl` for a link: a plain click stays on the page; opening in a new tab or window works as usual. */
export function followInPage(href: string) {
  return (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setUrl(href);
  };
}
