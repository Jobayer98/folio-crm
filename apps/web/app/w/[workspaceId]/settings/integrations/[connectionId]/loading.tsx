import { PageSkeleton } from "../../../../../../components/shared/page-skeleton";
import { ConnectionSkeleton } from "../../../../../../features/integrations/public";

export default function Loading() {
  return (
    <PageSkeleton>
      <ConnectionSkeleton />
    </PageSkeleton>
  );
}
