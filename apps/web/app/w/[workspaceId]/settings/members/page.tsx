import type { Metadata } from "next";
import { MembersSettings } from "../../../../../features/tenancy/members-settings";

export const metadata: Metadata = { title: "Members · Folio CRM" };

export default function MembersPage() {
  return <MembersSettings />;
}
