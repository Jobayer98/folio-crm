const partsOf = (currency: string) => new Intl.NumberFormat("en-US", { style: "currency", currency });
export const digitsOf = (currency: string) => partsOf(currency).resolvedOptions().maximumFractionDigits ?? 2;
export const symbolOf = (currency: string) => partsOf(currency).formatToParts(0).find(({ type }) => type === "currency")?.value ?? currency;

/** An amount in the smallest unit as someone would type it: 2950 of EUR is "29.50", and nothing is "". */
export function typedAmount(minor: number | null | undefined, currency: string): string {
  if (minor === null || minor === undefined) return "";
  const digits = digitsOf(currency);
  return minor % 10 ** digits === 0 ? String(minor / 10 ** digits) : (minor / 10 ** digits).toFixed(digits);
}
/** The amount in the smallest unit, null for an empty field, or what is wrong with it. */
export function readAmount(text: string, currency: string): { minor: number | null } | { problem: string } {
  const typed = text.trim();
  if (typed === "") return { minor: null };
  const digits = digitsOf(currency);
  if ((digits === 0 ? /^\d{1,12}$/ : new RegExp(`^\\d{1,12}(\\.\\d{1,${digits}})?$`)).test(typed)) return { minor: Math.round(Number(typed) * 10 ** digits) };
  return { problem: digits === 0 ? "Enter a whole amount, such as 2900." : "Enter an amount, such as 29 or 29.50." };
}
