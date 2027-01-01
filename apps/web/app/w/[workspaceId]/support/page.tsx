import type { Metadata } from "next";
import { RequestsList } from "../../../../features/support/public";

export const metadata: Metadata = { title: "Support" };

export default function Support() {
  return <RequestsList />;
}
