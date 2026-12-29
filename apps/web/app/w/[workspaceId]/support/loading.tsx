import { PageHeader } from "../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../components/shared/page-skeleton";
import { ButtonSkeleton } from "../../../../components/shared/skeletons";
import { RequestsSkeleton, pageDescription, pageTitle } from "../../../../features/support/public";

export default function Loading() {
  return (
    <PageSkeleton>
      <PageHeader title={pageTitle} description={pageDescription} actions={<ButtonSkeleton primary className="w-32" />} />
      <RequestsSkeleton />
    </PageSkeleton>
  );
}
