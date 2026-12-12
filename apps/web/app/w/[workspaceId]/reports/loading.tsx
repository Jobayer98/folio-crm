import { ReportsPageSkeleton } from "../../../../features/reports/public";

// Route loading boundary: the shell stays; the page area shows the reports' shape at once.
export default function Loading() {
  return <ReportsPageSkeleton />;
}
