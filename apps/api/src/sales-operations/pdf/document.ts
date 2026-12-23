/** What a quote's PDF says, already in words: the template only places it. */
export interface PdfDocument {
  number: string;
  version: number;
  workspace: string;
  company: string | null;
  contact: string | null;
  sentOn: string;
  validUntil: string;
  lines: Array<{ name: string; sku: string | null; description: string | null; quantity: string; unitPrice: string; discount: string; total: string }>;
  total: string;
  /** An amount or a quantity is so long that the columns share the page evenly. */
  wide: boolean;
  note: string | null;
  /** When it was sent, in seconds since 1970: the PDF's own date. */
  timestamp: number;
}
