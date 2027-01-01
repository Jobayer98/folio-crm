import { isTimeZone, phoneRegions, workspaceCurrencies } from "@folio/contracts/tenancy";

export interface Option {
  value: string;
  label: string;
  /** Muted text after the label, also searched: a calling code. */
  detail?: string;
}

let currencyOptions: Option[] | undefined;
let regionOptions: Option[] | undefined;
let zoneOptions: Option[] | undefined;

/** "EUR · Euro", in code order so type-ahead on the code works. */
export function currencies(): Option[] {
  if (!currencyOptions) {
    const names = new Intl.DisplayNames(["en"], { type: "currency" });
    currencyOptions = workspaceCurrencies.map((code) => ({ value: code, label: `${code} · ${names.of(code) ?? code}` }));
  }
  return currencyOptions;
}

/** Countries by English name, so type-ahead on the name works. */
export function regions(): Option[] {
  if (!regionOptions) {
    const names = new Intl.DisplayNames(["en"], { type: "region" });
    regionOptions = phoneRegions
      .map((code) => ({ value: code, label: names.of(code) ?? code }))
      .sort((a, b) => a.label.localeCompare(b.label, "en"));
  }
  return regionOptions;
}

function offset(zone: string) {
  const part = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
    .formatToParts(new Date())
    .find((p) => p.type === "timeZoneName")?.value;
  return part === "GMT" ? "UTC+00:00" : (part ?? "").replace("GMT", "UTC");
}

/** IANA names with their current offset, e.g. "Europe/Berlin (UTC+01:00)". */
export function timeZones(): Option[] {
  if (!zoneOptions) {
    zoneOptions = ["UTC", ...Intl.supportedValuesOf("timeZone").filter((zone) => zone !== "UTC")].map((zone) => ({
      value: zone,
      label: `${zone.replaceAll("_", " ")} (${offset(zone)})`,
    }));
  }
  return zoneOptions;
}

/** The browser's zone if the server accepts it, otherwise the one given. */
export function browserTimeZone(otherwise: string) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone && isTimeZone(zone) ? zone : otherwise;
}

/**
 * Suggested phone country from the browser locale, or none. Only a region the person's language settings name (such as
 * "en-GB") counts: a bare language is not expanded to its most likely region ("en" would become the United States),
 * which suggested the wrong country to people outside it.
 */
export function browserRegion(): string | null {
  for (const language of navigator.languages ?? [navigator.language]) {
    let region: string | undefined;
    try {
      region = new Intl.Locale(language).region;
    } catch {
      continue;
    }
    if (region && (phoneRegions as readonly string[]).includes(region)) return region;
  }
  return null;
}

/**
 * Regions whose usual currency code does not start with the region code. The rest follow ISO 4217, where a national
 * currency's code is the region code plus a letter (BD → BDT, GB → GBP). Only a suggestion: the person confirms it.
 */
const sharedCurrencies: Record<string, string> = {
  ...Object.fromEntries(
    ["AD", "AT", "AX", "BE", "BG", "BL", "CY", "DE", "EE", "ES", "FI", "FR", "GF", "GP", "GR", "HR", "IE", "IT", "LT", "LU",
      "LV", "MC", "ME", "MF", "MQ", "MT", "NL", "PM", "PT", "RE", "SI", "SK", "SM", "TF", "VA", "YT"].map((r) => [r, "EUR"]),
  ),
  ...Object.fromEntries(
    ["AS", "BQ", "EC", "FM", "GU", "IO", "MH", "MP", "PA", "PR", "PW", "SV", "TC", "TL", "UM", "VG", "VI"].map((r) => [r, "USD"]),
  ),
  ...Object.fromEntries(["AG", "AI", "DM", "GD", "KN", "LC", "MS", "VC"].map((r) => [r, "XCD"])),
  ...Object.fromEntries(["CC", "CX", "HM", "KI", "NF", "NR", "TV"].map((r) => [r, "AUD"])),
  ...Object.fromEntries(["CK", "NU", "PN", "TK"].map((r) => [r, "NZD"])),
  CW: "XCG", SX: "XCG", LI: "CHF", FO: "DKK", GL: "DKK", SJ: "NOK", BV: "NOK", GG: "GBP", JE: "GBP", IM: "GBP",
  GS: "GBP", EH: "MAD", PS: "ILS", VE: "VES",
};

/** A supported currency to suggest for a region, or none when the region has no single obvious one. */
export function suggestedCurrency(region: string | null): string | null {
  if (!region) return null;
  const shared = sharedCurrencies[region];
  if (shared) return (workspaceCurrencies as readonly string[]).includes(shared) ? shared : null;
  const national = workspaceCurrencies.filter((code) => code.startsWith(region));
  return national.length === 1 ? (national[0] ?? null) : null;
}
