import type { Metadata } from "next";
import { Suspense } from "react";
import { ContactsList } from "../../../../features/customers/public";

export const metadata: Metadata = { title: "Contacts · Folio CRM" };

export default function ContactsPage() {
  // The list reads its filters from the URL (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense>
      <ContactsList />
    </Suspense>
  );
}
