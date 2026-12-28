import type { Metadata } from "next";
import { IBM_Plex_Sans } from "next/font/google";
import { connection } from "next/server";
import type { ReactNode } from "react";
import "./design-system.css";
import "./tailwind.css";

// Self-hosted at build time: browsers never contact Google, and the size-adjusted fallback avoids layout shift.
const plex = IBM_Plex_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600"],
  display: "swap",
  variable: "--font-plex",
});

export const metadata: Metadata = { title: "Folio CRM" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page is rendered per request: one built ahead of time could not carry that request's script nonce, and the
  // browser would refuse all its scripts.
  await connection();
  return (
    <html lang="en" className={plex.variable} data-scroll-behavior="smooth">
      <body>{children}</body>
    </html>
  );
}
