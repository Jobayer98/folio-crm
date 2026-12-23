import type { components } from "@folio/contracts";
import { Clock, CircleCheck, CircleX, Download, History, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";

export type SharedQuote = components["schemas"]["SharedQuote"];

// The same words as in the PDF, whatever the visitor's own settings are.
const days = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const dayText = (day: string) => days.format(new Date(`${day}T00:00:00Z`));
const plain = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
const decimal = (format: Intl.NumberFormat, value: string) => (format.format as (value: string | number) => string)(value);

/** A quote as its customer sees it. Nothing here needs a session, and nothing here runs in the browser. */
export function SharedQuoteView({ quote, pdfHref }: { quote: SharedQuote; pdfHref: string }) {
  const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: quote.currency });
  const money = (amount: string) => decimal(currency, amount);
  const customer = [quote.companyName, quote.contactName].filter(Boolean).join("\n");
  return (
    <div className="grid min-w-0 gap-6 md:gap-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
          <p className="m-0 font-medium text-ink-muted">{quote.workspaceName}</p>
          <h1 className="m-0 text-2xl font-semibold tracking-tight text-ink">Quote {quote.number}</h1>
          <p className="m-0 text-sm text-ink-muted">Version {quote.version}</p>
        </div>
        {quote.pdfReady && (
          <Button asChild>
            <a href={pdfHref} download>
              <Download aria-hidden="true" />
              Download PDF
            </a>
          </Button>
        )}
      </header>
      <State quote={quote} />
      <dl className="m-0 flex flex-wrap gap-x-8 gap-y-4 text-sm">
        {customer && (
          <Fact label="Prepared for" className="w-full md:mr-auto md:w-auto">
            <span className="whitespace-pre-line">{customer}</span>
          </Fact>
        )}
        <Fact label="Date">{dayText(quote.sentOn)}</Fact>
        <Fact label="Valid until">{dayText(quote.validUntil)}</Fact>
      </dl>
      <section aria-labelledby="shared-lines" className="min-w-0">
        <h2 id="shared-lines" className="sr-only">
          Lines
        </h2>
        <table aria-labelledby="shared-lines" className="hidden w-full border-separate border-spacing-0 text-left text-sm md:table">
          <thead className="text-xs text-ink-subtle [&_th]:border-b [&_th]:border-border [&_th]:font-medium">
            <tr>
              <th scope="col" className="py-2.5 pr-4">
                Item
              </th>
              {["Quantity", "Unit price", "Discount", "Total"].map((label) => (
                <th key={label} scope="col" className="py-2.5 pl-4 text-right whitespace-nowrap">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {quote.lines.map((line, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a sent quote's lines never change, and they carry no ID.
              <tr key={index} className="align-top [&>td]:border-b [&>td]:border-border-subtle [&>td]:py-3">
                <td className="pr-4 [overflow-wrap:anywhere]">
                  <Item line={line} />
                </td>
                <td className="pl-4 text-right tabular-nums">{quantity(line)}</td>
                <td className="pl-4 text-right whitespace-nowrap tabular-nums">{money(line.unitPrice)}</td>
                <td className="pl-4 text-right whitespace-nowrap tabular-nums">{discount(line)}</td>
                <td className="pl-4 text-right font-medium whitespace-nowrap tabular-nums">{money(line.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <ul aria-labelledby="shared-lines" className="m-0 grid list-none border-t border-border p-0 md:hidden">
          {quote.lines.map((line, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a sent quote's lines never change, and they carry no ID.
            <li key={index} className="grid gap-1.5 border-b border-border-subtle py-3 text-sm [overflow-wrap:anywhere]">
              <Item line={line} />
              <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="text-ink-muted tabular-nums">
                  {quantity(line)} × {money(line.unitPrice)}
                  {discount(line) && `, less ${discount(line)}`}
                </span>
                <span className="font-medium tabular-nums">{money(line.lineTotal)}</span>
              </span>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-baseline justify-between gap-3 pt-4">
          <span className="text-sm text-ink-muted">Prices exclude tax.</span>
          <span className="text-lg font-semibold tabular-nums [overflow-wrap:anywhere]">Total {money(quote.subtotal)}</span>
        </div>
      </section>
      {quote.note && (
        <section aria-labelledby="shared-note" className="grid gap-1 text-sm">
          <h2 id="shared-note" className="m-0 text-meta font-medium text-ink-muted">
            Note
          </h2>
          <p className="m-0 whitespace-pre-line text-ink [overflow-wrap:anywhere]">{quote.note}</p>
        </section>
      )}
      {!quote.pdfReady && <p className="m-0 text-sm text-ink-muted">The PDF of this quote is not ready yet. Open this page again later to download it.</p>}
    </div>
  );
}

type Line = SharedQuote["lines"][number];
const quantity = (line: Line) => [decimal(plain, line.quantity), line.unit].filter(Boolean).join(" ");
const discount = (line: Line) => (Number(line.discountPercent) === 0 ? "" : `${decimal(plain, line.discountPercent)}%`);

function Item({ line }: { line: Line }) {
  return (
    <span className="grid gap-0.5">
      <span className="font-medium text-ink">{line.name}</span>
      {line.sku && <span className="text-ink-muted">{line.sku}</span>}
      {line.description && <span className="whitespace-pre-line text-ink-muted">{line.description}</span>}
    </span>
  );
}

function Fact({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("grid min-w-0 content-start gap-0.5 [overflow-wrap:anywhere]", className)}>
      <dt className="text-meta text-ink-muted">{label}</dt>
      <dd className="m-0 text-ink">{children}</dd>
    </div>
  );
}

/** What the customer should know before they rely on it. A quote that is still open needs no words. */
function State({ quote }: { quote: SharedQuote }) {
  const states: Partial<Record<SharedQuote["status"], [LucideIcon, string, string, string]>> = {
    ACCEPTED: [CircleCheck, "bg-success-tint", "text-success", "This quote was accepted."],
    DECLINED: [CircleX, "bg-surface-muted", "text-ink-muted", "This quote was declined."],
    EXPIRED: [Clock, "bg-warning-tint", "text-warning", `This quote has expired. Ask ${quote.workspaceName} for a new one if you are still interested.`],
    SUPERSEDED: [History, "bg-warning-tint", "text-warning", `A newer version replaced this quote. Ask ${quote.workspaceName} for it.`],
  };
  const state = states[quote.status];
  if (!state) return null;
  const [Icon, surface, ink, words] = state;
  return (
    <p className={cn("m-0 flex items-start gap-3 rounded-control px-4 py-3 text-sm text-ink", surface)}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", ink)} aria-hidden="true" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{words}</span>
    </p>
  );
}
