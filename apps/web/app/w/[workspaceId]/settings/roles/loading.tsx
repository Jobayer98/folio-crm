import { PageHeader } from "../../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { RolesSkeleton } from "../../../../../features/tenancy/roles-settings";

export default function Loading() {
  return (
    <PageSkeleton className="gap-8">
      <PageHeader
        level={2}
        title="Roles & permissions"
        description="Decide what each person can see and do. Built-in roles are fixed; custom roles grant only what you choose."
      />
      <RolesSkeleton />
    </PageSkeleton>
  );
}
