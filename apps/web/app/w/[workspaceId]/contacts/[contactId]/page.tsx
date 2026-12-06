import type { Metadata } from "next";
import { Suspense } from "react";
import { ContactDetail } from "../../../../../features/customers/public";

export const metadata: Metadata = { title: "Contact · Folio CRM" };

export default function ContactPage() {
  return (
    <Suspense>
      <ContactDetail />
    </Suspense>
  );
}
