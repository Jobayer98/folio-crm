import { headers } from "next/headers";
import { apiOrigin, onBehalfOf } from "../../lib/api-origin";

/** What a public address answers; null when it leads to nothing, whatever the reason. */
export async function readPublic<T>(path: string): Promise<T | null | "unavailable"> {
  try {
    const answer = await fetch(`${apiOrigin()}${path}`, { cache: "no-store", headers: onBehalfOf(await headers()), signal: AbortSignal.timeout(5000) });
    if (answer.status === 404) return null;
    return answer.ok ? ((await answer.json()) as { data: T }).data : "unavailable";
  } catch {
    return "unavailable";
  }
}
