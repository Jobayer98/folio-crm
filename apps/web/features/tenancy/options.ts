import { isTimeZone, phoneRegions, workspaceCurrencies } from "@folio/contracts/tenancy";

export interface Option {
  value: string;
  label: string;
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

/** The browser's zone if the server accepts it, otherwise UTC. */
export function browserTimeZone() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone && isTimeZone(zone) ? zone : "UTC";
}

/** Suggested phone country from the browser locale (Tenancy §J), or none. */
export function browserRegion(): string | null {
  for (const language of navigator.languages ?? [navigator.language]) {
    const region = new Intl.Locale(language).maximize().region;
    if (region && (phoneRegions as readonly string[]).includes(region)) return region;
  }
  return null;
}
