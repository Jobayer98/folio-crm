import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./design-system.css";

export const metadata: Metadata = { title: "Folio CRM" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
