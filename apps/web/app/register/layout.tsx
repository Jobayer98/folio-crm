import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Create account · Folio CRM" };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
