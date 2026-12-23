import { quoteLines, type quotes } from "@folio/database/schema/sales-operations";
import { and, asc, eq, sql } from "drizzle-orm";
import { customerNames } from "../customers/public.js";
import type { Transaction } from "../platform/public.js";
import { dealCompanyId } from "../sales/public.js";
import { workspaceSettings } from "../tenancy/public.js";
import type { PdfDocument } from "./pdf/document.js";

export type QuoteRow = typeof quotes.$inferSelect;
export type QuoteLineRow = typeof quoteLines.$inferSelect;

export const linesOf = (tx: Transaction, quote: Pick<QuoteRow, "workspaceId" | "id">): Promise<QuoteLineRow[]> =>
  tx.select().from(quoteLines).where(and(eq(quoteLines.workspaceId, quote.workspaceId), eq(quoteLines.quoteId, quote.id))).orderBy(asc(quoteLines.position));

/** Everything a sent quote tells its customer, on the shared page and in the PDF; nothing of it needs a member's rights. */
export interface CustomerQuote {
  workspaceName: string;
  currency: string;
  companyName: string | null;
  contactName: string | null;
  /** The day it was sent, in the workspace's time zone. */
  sentOn: string;
  lines: QuoteLineRow[];
}

/** For a version that was sent. The caller has decided who may read it. */
export async function customerQuote(tx: Transaction, quote: QuoteRow): Promise<CustomerQuote> {
  if (!quote.sentAt) throw new Error("A draft is not shown to a customer.");
  const { name, currency, timezone } = await workspaceSettings(tx, quote.workspaceId);
  const names = await customerNames(tx, quote.workspaceId, { companyId: await dealCompanyId(tx, quote.workspaceId, quote.dealId), contactId: quote.contactId });
  const { rows } = await tx.execute<{ day: string }>(sql`select to_char(${quote.sentAt.toISOString()}::timestamptz at time zone ${timezone}::text, 'YYYY-MM-DD') as day`);
  if (!rows[0]) throw new Error("The database gave no date.");
  return { workspaceName: name, currency, companyName: names.company, contactName: names.contact, sentOn: rows[0].day, lines: await linesOf(tx, quote) };
}

const days = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const dayText = (day: string) => days.format(new Date(`${day}T00:00:00Z`));
// Decimal strings are formatted as strings, so no digit is lost.
const decimal = (format: Intl.NumberFormat, value: string) => (format.format as (value: string | number) => string)(value);
const plain = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });

const letters = new Intl.Segmenter("en", { granularity: "grapheme" });
/** Lets a word too long for its column break; a layout never breaks inside a word by itself. */
const breakable = (text: string) =>
  text.replace(/\S{25,}/gu, (word) => Array.from(letters.segment(word), ({ segment }, index) => (index > 0 && index % 12 === 0 ? `\u200b${segment}` : segment)).join(""));
const breakableOrNull = (text: string | null) => (text === null ? null : breakable(text));

export function pdfDocument(quote: QuoteRow, content: CustomerQuote): PdfDocument {
  const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: content.currency });
  const money = (amount: string) => decimal(currency, amount);
  const lines = content.lines.map((line) => ({
    name: breakable(line.name),
    sku: breakableOrNull(line.sku),
    description: breakableOrNull(line.description),
    quantity: [decimal(plain, line.quantity), line.unit && breakable(line.unit)].filter(Boolean).join(" "),
    unitPrice: money(line.unitPrice),
    discount: Number(line.discountPercent) === 0 ? "" : `${decimal(plain, line.discountPercent)}%`,
    total: money(line.lineTotal),
  }));
  return {
    number: quote.number,
    version: quote.version,
    workspace: breakable(content.workspaceName),
    company: breakableOrNull(content.companyName),
    contact: breakableOrNull(content.contactName),
    sentOn: dayText(content.sentOn),
    validUntil: dayText(quote.validUntil),
    lines,
    total: money(quote.subtotal),
    wide: lines.some((line) => line.unitPrice.length + line.total.length > 32 || line.quantity.length > 18),
    note: breakableOrNull(quote.note),
    timestamp: Math.floor((quote.sentAt?.getTime() ?? 0) / 1000),
  };
}

/** A name every computer can save: a quote's number has only letters, digits and `. / _ -` in it. */
export const pdfName = (quote: Pick<QuoteRow, "number" | "version">) => `Quote ${quote.number.replaceAll("/", "-")} v${quote.version}.pdf`;
