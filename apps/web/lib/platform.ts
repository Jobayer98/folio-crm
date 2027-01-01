import type { components } from "@folio/contracts";
import { settingsDefaults } from "@folio/contracts/platform-settings";
import { headers } from "next/headers";
import { cache } from "react";
import { apiOrigin, onBehalfOf } from "./api-origin";

export type Platform = components["schemas"]["PlatformInfo"];

const { general, branding, registration, security } = settingsDefaults({ supportEmail: null, trialDays: 0, graceDays: 0 });
/** How Folio looks and works as long as no operator says otherwise. */
export const standardPlatform: Platform = {
  name: general.platformName,
  productName: branding.productName,
  accentColor: branding.accentColor,
  poweredBy: branding.poweredBy,
  statusPageUrl: general.statusPageUrl,
  defaultTimezone: general.defaultTimezone,
  registration: registration.mode,
  passwordMinLength: security.userPasswordLength,
  workspacesPerUser: registration.workspacesPerUser,
};

/** Every page waits for this, so an API that does not answer must not hold them up for long. */
const PATIENCE_MS = 1500;

/**
 * The platform's name, look and registration rules, read once for each page this server renders. Without an answer the
 * page shows the standard ones: the API still decides what is allowed.
 */
export const readPlatform = cache(async (): Promise<Platform> => {
  try {
    const answer = await fetch(`${apiOrigin()}/api/v1/platform`, { cache: "no-store", headers: onBehalfOf(await headers()), signal: AbortSignal.timeout(PATIENCE_MS) });
    return answer.ok ? ((await answer.json()) as { data: Platform }).data : standardPlatform;
  } catch {
    return standardPlatform;
  }
});
