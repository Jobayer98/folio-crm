import type { components } from "@folio/contracts";
import { checkResponse, submitAuth } from "./transport";

type Schema = components["schemas"];
export type SessionAction = { kind: "restore" | "logout" } | { kind: "login"; input: Schema["LoginInput"] };

export async function loadSession(
  action: SessionAction,
  signal: AbortSignal,
): Promise<Schema["IdentityData"] | null> {
  // The second tab checks /me after the first tab has installed its rotated cookies.
  return navigator.locks.request("folio-session", { signal }, async () => {
    let response: Response;
    if (action.kind === "restore") {
      response = await fetch("/api/v1/auth/me", { cache: "no-store", signal });
      if (response.status === 401) response = await submitAuth("refresh", {}, signal);
    } else {
      response = await submitAuth(action.kind, action.kind === "login" ? action.input : {}, signal);
    }
    if (response.status === 401 && action.kind === "restore") return null;
    await checkResponse(response);
    if (action.kind === "logout") return null;
    const body: Schema["IdentityResponse"] = await response.json();
    return body.data;
  });
}
