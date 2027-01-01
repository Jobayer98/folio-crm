import type { Metadata } from "next";
import { WebhooksSettings } from "../../../../../features/integrations/public";

export const metadata: Metadata = { title: "Webhooks · Folio CRM" };

export default function WebhooksPage() {
  return <WebhooksSettings />;
}
