import { PageHeader } from "../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../components/shared/page-skeleton";
import { AccountSecuritySkeleton, securityDescription } from "../../../../features/account/public";

export default function Loading() {
  return (
    <PageSkeleton className="max-w-content">
      <PageHeader title="Security" description={securityDescription} />
      <AccountSecuritySkeleton />
    </PageSkeleton>
  );
}
