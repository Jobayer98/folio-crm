/**
 * Gives the focus a place when what had it is gone, such as a button whose row was just dealt with: a keyboard would
 * start over at the top of the page otherwise. Focus that is somewhere already stays there.
 */
export function rescueFocus(...places: ReadonlyArray<HTMLElement | string | null>) {
  // A dialog that closes gives the focus back in a timer of its own, which comes first.
  window.setTimeout(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    for (const place of places) {
      const element = typeof place === "string" ? document.getElementById(place) : place;
      if (!element?.isConnected) continue;
      element.focus();
      if (document.activeElement === element) return;
    }
  });
}
