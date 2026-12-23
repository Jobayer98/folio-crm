/** Where this server reaches the API: `API_URL` when it runs elsewhere (its own container), else this machine. */
export const apiOrigin = () => process.env.API_URL ?? `http://127.0.0.1:${process.env.API_PORT ?? "3001"}`;

/**
 * For reads this server makes for a visitor: whom it reads for, so that one visitor's requests do not use up everybody's
 * limit. The API believes it only from the addresses in its TRUSTED_PROXIES.
 */
export function onBehalfOf(incoming: Headers): Record<string, string> {
  const visitor = incoming.get("x-forwarded-for");
  return visitor ? { "X-Forwarded-For": visitor } : {};
}
