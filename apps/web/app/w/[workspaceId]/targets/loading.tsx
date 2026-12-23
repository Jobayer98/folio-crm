import { TargetsPageSkeleton } from "../../../../features/sales-operations/public";

// Route loading boundary: the shell stays; the page area shows the targets' shape at once.
export default function Loading() {
  return <TargetsPageSkeleton />;
}
