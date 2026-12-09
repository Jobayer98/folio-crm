/**
 * Screen-reader announcement for a region that is loading. Put it first inside the skeleton container and mark the
 * container `aria-busy="true"`. Nothing is shown: routine loading has no visible text, and the skeleton itself is
 * decorative (`aria-hidden`).
 */
export function LoadingStatus({ label }: { label: string }) {
  return (
    <span role="status" className="sr-only">
      {label}
    </span>
  );
}
