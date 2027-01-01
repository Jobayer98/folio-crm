/** Room left beside the item, so that the next one shows and the row can be seen to go on. */
const PEEK = 32;

/** How far a sideways scrolling row must be scrolled for one of its items to be in sight; unchanged when it is. All in pixels. */
export function scrollToShow(row: { scrolled: number; width: number }, item: { start: number; width: number }): number {
  const end = item.start + item.width;
  if (item.start >= row.scrolled && end <= row.scrolled + row.width) return row.scrolled;
  // An item wider than the row shows its beginning.
  const first = item.start < row.scrolled || item.width + PEEK > row.width;
  return Math.max(0, first ? item.start - PEEK : end + PEEK - row.width);
}
