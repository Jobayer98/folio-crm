import { PageSkeleton } from "../../../components/shared/page-skeleton";
import { HomeSkeleton } from "../../../features/home/public";

// Route loading boundary for the home page, and for any page without a closer one.
export default function Loading() {
  return (
    <PageSkeleton>
      <HomeSkeleton />
    </PageSkeleton>
  );
}
