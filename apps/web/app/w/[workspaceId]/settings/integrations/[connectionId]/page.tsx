import type { Metadata } from "next";
import { ConnectionDetail } from "../../../../../../features/integrations/public";

export const metadata: Metadata = { title: "Connection · Integrations · Folio CRM" };

export default function ConnectionPage() {
  return <ConnectionDetail />;
}
