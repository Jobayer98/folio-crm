import type { Metadata } from "next";
import { Suspense } from "react";
import Loading from "./loading";
import { RecordEmails } from "../../../../../features/communication/public";
import { RecordFiles } from "../../../../../features/files/public";
import { CompanyDetail } from "../../../../../features/customers/public";

export const metadata: Metadata = { title: "Company · Folio CRM" };

export default function CompanyPage() {
  return (
    <Suspense fallback={<Loading />}>
      <CompanyDetail emails={<RecordEmails />} files={<RecordFiles />} />
    </Suspense>
  );
}
