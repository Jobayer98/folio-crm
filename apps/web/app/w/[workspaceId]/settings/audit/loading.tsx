import { PageHeader } from "../../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { AuditSkeleton } from "../../../../../features/audit/public";

export default function Loading() {
  return (
    <PageSkeleton>
      <PageHeader level={2} title="Audit log" description="Every change to records, members and settings, newest first. Only owners and admins see it." />
      <AuditSkeleton />
    </PageSkeleton>
  );
}
