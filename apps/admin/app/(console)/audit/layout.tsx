import type { ReactNode } from "react";
import { AuditPage } from "../../../features/audit/audit-page";

/** The list stays in place while an entry opens beside it; which entry that is stands in the address. */
export default function AuditLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <AuditPage />
      {children}
    </>
  );
}
