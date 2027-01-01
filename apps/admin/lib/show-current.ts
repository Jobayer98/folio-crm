const AIR = 16;
/** Scrolls a list of links, and only the list, until the link of the current page can be seen. */
export function showCurrent(list: HTMLElement | null): void {
  const link = list?.querySelector('[aria-current="page"]');
  if (!list || !link) return;
  const [frame, at] = [list.getBoundingClientRect(), link.getBoundingClientRect()];
  if (at.top < frame.top || at.bottom > frame.bottom) list.scrollTop += at.bottom > frame.bottom ? at.bottom - frame.bottom + AIR : at.top - frame.top - AIR;
  if (at.left < frame.left || at.right > frame.right) list.scrollLeft += at.right > frame.right ? at.right - frame.right + AIR : at.left - frame.left - AIR;
}
