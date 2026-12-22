import { PageSkeleton } from "../../../../../../components/shared/page-skeleton";
import { FormBuilderSkeleton } from "../../../../../../features/acquisition/public";

export default function Loading() {
  return (
    <PageSkeleton>
      <FormBuilderSkeleton />
    </PageSkeleton>
  );
}
