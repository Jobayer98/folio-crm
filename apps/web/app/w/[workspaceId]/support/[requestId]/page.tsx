import type { Metadata } from "next";
import { RequestPage } from "../../../../../features/support/public";

export const metadata: Metadata = { title: "Support request" };

export default function SupportRequest() {
  return <RequestPage />;
}
