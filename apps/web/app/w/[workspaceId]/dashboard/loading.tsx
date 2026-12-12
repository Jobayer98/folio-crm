import { DashboardPageSkeleton } from "../../../../features/reports/public";

// Route loading boundary: the shell stays; the page area shows the dashboard's shape at once.
export default function Loading() {
  return <DashboardPageSkeleton />;
}
