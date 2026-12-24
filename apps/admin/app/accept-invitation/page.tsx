import type { Metadata } from "next";
import { AcceptInvitation } from "../../features/auth/links";

export const metadata: Metadata = { title: "Welcome · Folio Platform Admin" };

export default function Page() {
  return <AcceptInvitation />;
}
