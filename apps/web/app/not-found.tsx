import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "../components/ui/button";
import { readPlatform } from "../lib/platform";

// The root layout names the pages below it, and this one stands beside it.
export const generateMetadata = async (): Promise<Metadata> => ({ title: { absolute: `Page not found · ${(await readPlatform()).name}` } });

/** Any address Folio has no page for. The sign-in page sends a signed-in user on into their workspace. */
export default async function NotFound() {
  const { name } = await readPlatform();
  return (
    <main className="grid min-h-svh place-items-center bg-surface-subtle p-6 text-sm">
      <div className="grid max-w-md justify-items-center gap-4 text-center">
        <h1 className="m-0 text-xl font-semibold text-ink">Page not found</h1>
        <p className="m-0 text-sm text-ink-muted">The address may be mistyped, or the page may have moved.</p>
        <Button variant="primary" asChild>
          <Link href="/login">Go to {name}</Link>
        </Button>
      </div>
    </main>
  );
}
