import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { QuoteFrame } from "./frame";
import { type SharedQuote, SharedQuoteView } from "../../../features/shared-quote/public";
import { apiOrigin, onBehalfOf } from "../../../lib/api-origin";

type Props = { params: Promise<{ token: string }> };

/** The quote a link opens; null when it opens none, whatever the reason. Once per request, as the server counts it. */
const load = cache(async (token: string): Promise<SharedQuote | null | "unavailable"> => {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  try {
    const answer = await fetch(`${apiOrigin()}/public/quotes/${token}`, { cache: "no-store", headers: onBehalfOf(await headers()), signal: AbortSignal.timeout(5000) });
    if (answer.status === 404) return null;
    return answer.ok ? ((await answer.json()) as { data: SharedQuote }).data : "unavailable";
  } catch {
    return "unavailable";
  }
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const quote = await load((await params).token);
  const robots = { index: false, follow: false };
  if (quote === null) return { title: { absolute: "Quote not found" }, robots };
  return { title: { absolute: quote === "unavailable" ? "Quote not available" : `Quote ${quote.number} · ${quote.workspaceName}` }, robots };
}

/** A shared quote's page: no session, no cookie. */
export default async function SharedQuotePage({ params }: Props) {
  const { token } = await params;
  const quote = await load(token);
  if (!quote) notFound();
  return (
    <QuoteFrame>
      {quote === "unavailable" ? (
        <div className="grid justify-items-start gap-3">
          <h1 className="m-0 text-xl font-semibold text-ink">This quote can't be shown right now</h1>
          <p className="m-0 text-ink-muted">Try again in a moment.</p>
          <a href={`/q/${token}`} className="text-sm font-medium">
            Try again
          </a>
        </div>
      ) : (
        <SharedQuoteView quote={quote} pdfHref={`/public/quotes/${token}/pdf`} />
      )}
    </QuoteFrame>
  );
}
