import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { Providers } from "../features/shell/providers";
import "./globals.css";

// Self-hosted at build time: browsers never contact Google.
const inter = Inter({ subsets: ["latin", "latin-ext"], weight: ["400", "500", "600"], display: "swap", variable: "--font-inter" });

export const metadata: Metadata = { title: "Folio Platform Admin", robots: { index: false, follow: false } };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page is rendered per request: one built ahead of time could not carry that request's script nonce, and the
  // browser would refuse all its scripts.
  await connection();
  return (
    <html lang="en" className={inter.variable}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
