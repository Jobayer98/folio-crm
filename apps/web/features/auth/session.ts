import type { components } from "@folio/contracts";
import { checkResponse, submitAuth } from "./transport";

type Schema = components["schemas"];
type Identity = Schema["IdentityData"];
export type SessionAction =
  | { kind: "restore" | "logout" | "demo" }
  | { kind: "login"; input: Schema["LoginInput"] }
  | { kind: "code"; input: Schema["VerifyMfaChallengeInput"] };

/** Thrown for a sign-in whose password was right: it goes on with a code, sent as the action "code" with this token. */
export class CodeRequired extends Error {
  constructor(readonly challengeToken: string) {
    super("A code is needed to sign in.");
  }
}

/*
 * What this tab knows about its session, in memory only (never stored): `undefined` until a check answers, then the
 * identity or `null` for signed out. It lets the next page render at once after sign in or sign out instead of
 * checking again; the API still authorizes every call. The epoch goes up on every sign in, sign out and change
 * announced by another tab, so an answer to a check that started before such a change is never used.
 */
let known: Identity | null | undefined;
let epoch = 0;
let pending: { epoch: number; result: Promise<Identity | null> } | null = null;

/** The identity this tab last confirmed: an identity, `null` when signed out, `undefined` when not known. */
export function knownIdentity() {
  return known;
}

function invalidate() {
  epoch += 1;
  known = undefined;
  pending = null;
}

async function call(action: SessionAction, signal: AbortSignal): Promise<Identity | null> {
  // The second tab checks /me after the first tab has installed its rotated cookies.
  return navigator.locks.request("folio-session", { signal }, async () => {
    let response: Response;
    if (action.kind === "restore") {
      response = await fetch("/api/v1/auth/me", { cache: "no-store", signal });
      if (response.status === 401) response = await submitAuth("refresh", {}, signal);
    } else {
      response = await submitAuth(action.kind === "code" ? "mfa/challenge" : action.kind, "input" in action ? action.input : {}, signal);
    }
    // 401 on a check means signed out; on sign out it means the session had already ended, the outcome asked for.
    // Every other failure (network, server, rate limit) throws, so callers never mistake it for signed out.
    if (response.status === 401 && (action.kind === "restore" || action.kind === "logout")) return null;
    await checkResponse(response);
    if (action.kind === "logout") return null;
    if (response.status === 202) {
      const challenge: Schema["MfaChallengeResponse"] = await response.json();
      throw new CodeRequired(challenge.data.challengeToken);
    }
    const body: Schema["IdentityResponse"] = await response.json();
    return body.data;
  });
}

/** Waits for `result`, but lets this caller stop waiting without cancelling the work other callers share. */
function until<T>(result: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    result.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/**
 * Checks, starts or ends the session. Concurrent checks share one request. A check overtaken by a sign in, sign out
 * or a change in another tab is repeated, so its caller never receives the identity from before the change.
 * Throws `CodeRequired` when signing in needs a second step.
 */
export async function loadSession(action: SessionAction, signal: AbortSignal): Promise<Identity | null> {
  if (action.kind !== "restore") {
    invalidate();
    const started = epoch;
    const user = await call(action, signal);
    if (epoch === started) known = user;
    return user;
  }
  for (;;) {
    if (!pending) {
      const started = epoch;
      const result = call(action, new AbortController().signal).then((user) => {
        if (epoch === started) known = user;
        return user;
      });
      const entry = { epoch: started, result };
      pending = entry;
      void result.finally(() => {
        if (pending === entry) pending = null;
      }).catch(() => undefined);
    }
    const entry = pending;
    const user = await until(entry.result, signal);
    if (entry.epoch === epoch) return user;
  }
}

const listeners = new Set<() => void>();
let channel: BroadcastChannel | null = null;

function connect() {
  if (!channel) {
    channel = new BroadcastChannel("folio-session");
    channel.onmessage = () => {
      invalidate();
      for (const listener of listeners) listener();
    };
  }
  return channel;
}

/** Calls `listener` when the session changed elsewhere: in another tab, or (see `announceSessionChange`) in this one. */
export function subscribeSession(listener: () => void) {
  connect();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Tells other tabs the session changed. `here` also tells this tab's own listeners and forgets what it knew, for a
 * change this tab learned about only indirectly (an expired session found by a data call, a password reset).
 */
export function announceSessionChange({ here = false }: { here?: boolean } = {}) {
  connect().postMessage("identity-changed");
  if (here) {
    invalidate();
    for (const listener of listeners) listener();
  }
}
