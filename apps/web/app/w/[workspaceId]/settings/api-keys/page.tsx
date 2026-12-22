import type { Metadata } from "next";
import { ApiKeysSettings } from "../../../../../features/integrations/public";

export const metadata: Metadata = { title: "API keys · Folio CRM" };

export default function ApiKeysPage() {
  return <ApiKeysSettings />;
}
