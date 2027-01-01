"use client";
import { type RefObject, useLayoutEffect } from "react";
import { scrollToShow } from "./scroll-to-show";

/**
 * Keeps the chosen item of a sideways scrolling row in sight: when another is chosen, when the items change, and when a
 * turned phone makes the row narrower. The row must be positioned, as the item's place is measured from it. Give a
 * `chosen` that changes with the item.
 */
export function useKeepInSight(row: RefObject<HTMLElement | null>, selector: string, chosen: string, items: number) {
  // Not `scrollIntoView`, which would also scroll the page to a row further up or down.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run again when the chosen item or the items change.
  useLayoutEffect(() => {
    const node = row.current;
    if (!node) return;
    const show = () => {
      const item = node.querySelector<HTMLElement>(selector);
      if (item) node.scrollLeft = scrollToShow({ scrolled: node.scrollLeft, width: node.clientWidth }, { start: item.offsetLeft, width: item.offsetWidth });
    };
    show();
    const resized = new ResizeObserver(show);
    resized.observe(node);
    return () => resized.disconnect();
  }, [row, selector, chosen, items]);
}
