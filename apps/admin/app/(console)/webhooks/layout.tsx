import type { ReactNode } from "react";
import { WebhooksPage } from "../../../features/webhooks/webhooks-page";

/** The list stays in place while a delivery opens beside it; which one that is stands in the address. */
export default function WebhooksLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <WebhooksPage />
      {children}
    </>
  );
}
