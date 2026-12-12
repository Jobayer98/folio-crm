import type { Metadata } from "next";
import { AuditLog } from "../../../../../features/audit/public";

export const metadata: Metadata = { title: "Audit log · Folio CRM" };

export default function AuditPage() {
  return <AuditLog />;
}
