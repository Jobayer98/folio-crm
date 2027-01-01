import { totpUri as uriFor } from "../auth/public.js";

export { base32, matchTotp, newTotpKey, totpCode } from "../auth/public.js";

/** What the QR code holds. The issuer keeps an operator's entry apart from the same person's Folio account. */
export const totpUri = (key: Buffer, account: string) => uriFor(key, account, "Folio Admin");
