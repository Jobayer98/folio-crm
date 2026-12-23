import { QuoteFrame } from "./frame";

/** Every address without a working link, whether it never had one, was stopped or has ended: they look the same. */
export default function SharedQuoteNotFound() {
  return (
    <QuoteFrame>
      <div className="grid gap-3">
        <h1 className="m-0 text-xl font-semibold text-ink">Quote not found</h1>
        <p className="m-0 text-ink-muted">This link does not work, or no longer does. Check it, or ask the business that sent it to you for a new one.</p>
      </div>
    </QuoteFrame>
  );
}
