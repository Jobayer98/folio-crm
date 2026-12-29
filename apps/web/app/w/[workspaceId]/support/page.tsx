import type { Metadata } from "next";
import { RequestsList } from "../../../../features/support/public";

export const metadata: Metadata = { title: "Support · Folio CRM" };

export default function Support() {
  return <RequestsList />;
}
