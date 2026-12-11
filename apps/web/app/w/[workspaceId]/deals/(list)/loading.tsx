"use client";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { DealsPageSkeleton } from "../../../../../features/sales/public";

// Route loading boundary for deals: the shell stays; the page area shows the shape of the view being opened.
export default function Loading() {
  // The address says which view is coming. Reading it needs its own Suspense boundary while the page is prerendered.
  return (
    <Suspense fallback={<DealsPageSkeleton view="list" />}>
      <RequestedView />
    </Suspense>
  );
}

function RequestedView() {
  return <DealsPageSkeleton view={useSearchParams().get("view") === "board" ? "board" : "list"} />;
}
