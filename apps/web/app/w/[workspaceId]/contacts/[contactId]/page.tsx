import type { Metadata } from "next";
import { Suspense } from "react";
import Loading from "./loading";
import { RecordEmails } from "../../../../../features/communication/public";
import { RecordFiles } from "../../../../../features/files/public";
import { ContactDetail } from "../../../../../features/customers/public";

export const metadata: Metadata = { title: "Contact · Folio CRM" };

export default function ContactPage() {
  return (
    <Suspense fallback={<Loading />}>
      <ContactDetail emails={<RecordEmails />} files={<RecordFiles />} />
    </Suspense>
  );
}
