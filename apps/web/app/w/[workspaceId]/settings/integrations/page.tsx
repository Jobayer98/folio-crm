import type { Metadata } from "next";
import { IntegrationsSettings } from "../../../../../features/integrations/public";

export const metadata: Metadata = { title: "Integrations · Folio CRM" };

export default function IntegrationsPage() {
  return <IntegrationsSettings />;
}
