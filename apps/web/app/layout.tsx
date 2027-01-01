import type { Metadata } from "next";
import { IBM_Plex_Sans } from "next/font/google";
import { accentShades } from "@folio/contracts/platform-settings";
import { connection } from "next/server";
import type { CSSProperties, ReactNode } from "react";
import { platformName, readPlatform } from "../lib/platform";
import { PlatformProvider } from "../lib/platform-context";
import "./design-system.css";
import "./tailwind.css";

// Self-hosted at build time: browsers never contact Google, and the size-adjusted fallback avoids layout shift.
const plex = IBM_Plex_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600"],
  display: "swap",
  variable: "--font-plex",
});

export async function generateMetadata(): Promise<Metadata> {
  const name = await platformName();
  return { title: { default: name, template: `%s · ${name}` } };
}

/** The operator's accent color over the one in design-system.css and auth-card.css. */
function accentStyle(color: string | null): CSSProperties | undefined {
  if (color === null) return undefined;
  const { action, hover, active, ink, tint } = accentShades(color);
  return { "--accent": action, "--accent-hover": hover, "--accent-active": active, "--accent-ink": ink, "--accent-tint": tint } as CSSProperties;
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page is rendered per request: one built ahead of time could not carry that request's script nonce, and the
  // browser would refuse all its scripts.
  await connection();
  const platform = await readPlatform();
  return (
    <html lang="en" className={plex.variable} data-scroll-behavior="smooth" style={accentStyle(platform.accentColor)}>
      <body>
        <PlatformProvider platform={platform}>{children}</PlatformProvider>
      </body>
    </html>
  );
}
