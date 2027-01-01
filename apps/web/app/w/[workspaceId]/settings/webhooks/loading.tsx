import { PageHeader } from "../../../../../components/shared/page-header";
import { PageSkeleton } from "../../../../../components/shared/page-skeleton";
import { WebhooksSkeleton, webhooksDescription } from "../../../../../features/integrations/public";

export default function Loading() {
  return (
    <PageSkeleton>
      <PageHeader level={2} title="Webhooks" description={webhooksDescription} />
      <WebhooksSkeleton />
    </PageSkeleton>
  );
}
