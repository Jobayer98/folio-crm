import type { Metadata } from "next";
import { Suspense } from "react";
import Loading from "./loading";
import { ProductsList } from "../../../../features/sales-operations/public";

export const metadata: Metadata = { title: "Products · Folio CRM" };

export default function ProductsPage() {
  // The list reads its filters from the URL (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={<Loading />}>
      <ProductsList />
    </Suspense>
  );
}
