import { PageHeader } from "../../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { ApiKeysSkeleton, apiKeysDescription } from "../../../../../features/integrations/public";

export default function Loading() {
  return (
    <PageSkeleton>
      <PageHeader level={2} title="API keys" description={apiKeysDescription} />
      <ApiKeysSkeleton />
    </PageSkeleton>
  );
}
