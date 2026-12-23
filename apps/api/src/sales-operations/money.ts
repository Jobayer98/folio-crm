// Exact quote arithmetic (BR-SOP-002). Decimal strings become whole numbers of their smallest step, so nothing is ever
// rounded on the way; the one rounding is the line total's, half up to 2 decimals.

/** A plain decimal string as a whole number of `10^-places`: scaled("6.4", 2) is 640n. */
export function scaled(value: string, places: number): bigint {
  const [whole = "0", decimals = ""] = value.split(".");
  if (!/^[0-9]+$/.test(whole) || !/^[0-9]*$/.test(decimals) || decimals.length > places) throw new Error("Not a decimal of this scale.");
  return BigInt(whole + decimals.padEnd(places, "0"));
}

/** The same number back as text with exactly `places` decimals. */
export function decimal(value: bigint, places: number): string {
  const digits = value.toString().padStart(places + 1, "0");
  return `${digits.slice(0, -places)}.${digits.slice(-places)}`;
}

export interface Priced {
  quantity: string;
  unitPrice: string;
  discountPercent: string;
}

/** round_half_up(quantity × unit price × (1 − discount / 100), 2), in hundredths. */
function lineCents({ quantity, unitPrice, discountPercent }: Priced): bigint {
  // 3 + 2 + 4 decimals: the last factor is the share that remains, in ten-thousandths.
  const exact = scaled(quantity, 3) * scaled(unitPrice, 2) * (10_000n - scaled(discountPercent, 2));
  return (exact + 5_000_000n) / 10_000_000n;
}

/** Every total is stored and shown below 10^13. */
const LIMIT = 10n ** 15n;

/** Each line's total and their sum, or null when a total is too large to keep. */
export function totals(lines: readonly Priced[]): { lineTotals: string[]; subtotal: string } | null {
  const cents = lines.map(lineCents);
  const sum = cents.reduce((all, one) => all + one, 0n);
  if (sum >= LIMIT) return null;
  return { lineTotals: cents.map((one) => decimal(one, 2)), subtotal: decimal(sum, 2) };
}
