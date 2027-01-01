import type { components } from "@folio/contracts";

type Schema = components["schemas"];
const messages = new Map([
  ["INVALID_RESET", "This reset link is invalid, expired, or already used."],
  ["INVALID_VERIFICATION", "This verification link is invalid, expired, or already used."],
  ["REGISTRATION_CONFLICT", "Unable to register with these details."],
  ["REGISTRATION_CLOSED", "New accounts are by invitation only. Ask the owner of your workspace to invite you."],
  ["UNAUTHORIZED", "Unable to authenticate with these credentials."],
  ["FORBIDDEN", "Refresh the page and try again."],
  ["RATE_LIMITED", "Too many attempts. Please wait before trying again."],
  ["UNAVAILABLE", "The service is temporarily unavailable. Please try again."],
  ["INVALID_INPUT", "Check your details and try again."],
  ["INVALID_CODE", "Too many wrong codes. Sign in again with your password."],
  ["MFA_CHALLENGE_OVER", "That took too long or had too many wrong codes. Sign in again with your password."],
  ["NOT_FOUND", "The demo isn't available right now."],
]);

// Codes the user can act on from the message alone; other failures also show the request reference for support.
const selfExplanatory = new Set([
  "INVALID_RESET",
  "INVALID_VERIFICATION",
  "REGISTRATION_CONFLICT",
  "REGISTRATION_CLOSED",
  "UNAUTHORIZED",
  "RATE_LIMITED",
  "INVALID_INPUT",
  "INVALID_CODE",
  "MFA_CHALLENGE_OVER",
  "NOT_FOUND",
]);

export class AuthFailure extends Error {
  constructor(
    readonly code: string,
    readonly requestId?: string,
    /** Seconds from the server's Retry-After header on a 429. */
    readonly retryAfter?: number,
    /** Codes that may still be tried after a wrong one, on `INVALID_CODE`. */
    readonly attemptsLeft?: number,
    /** What is wrong with a field, by its name. */
    readonly details: Readonly<Record<string, string>> = {},
  ) {
    super(messages.get(code) ?? "Could not complete the request. Please try again.");
  }
}

function waitText(seconds: number) {
  const minutes = Math.ceil(seconds / 60);
  return minutes <= 1 ? "about a minute" : `about ${minutes} minutes`;
}

export function authMessage(error: unknown) {
  if (error instanceof AuthFailure) {
    if (error.code === "RATE_LIMITED" && error.retryAfter)
      return `Too many attempts. Try again in ${waitText(error.retryAfter)}.`;
    return error.message;
  }
  if (error instanceof TypeError) return "Check your connection and try again.";
  return "Could not complete the request. Please try again.";
}

/** The request reference to show with an error, for failures the user cannot fix by changing their input. */
export function authReference(error: unknown) {
  return error instanceof AuthFailure && !selfExplanatory.has(error.code) ? error.requestId : undefined;
}
export async function submitAuth(
  route: "login" | "mfa/challenge" | "demo" | "refresh" | "logout" | "register" | "verify" | "forgot-password" | "reset-password",
  input: Schema["LoginInput"] | Schema["VerifyMfaChallengeInput"] | Schema["RegisterInput"] | Schema["VerifyInput"] | Schema["SessionCommand"]
    | Schema["ForgotPasswordInput"] | Schema["ResetPasswordInput"],
  signal: AbortSignal,
) {
  const options = {
    signal,
    cache: "no-store" as const,
    credentials: "same-origin" as const,
  };
  const csrf = await fetch("/api/v1/auth/csrf", options);
  await checkResponse(csrf);
  const proof: Schema["CsrfResponse"] = await csrf.json();
  return fetch(`/api/v1/auth/${route}`, {
    ...options,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": proof.data.token,
    },
    body: JSON.stringify(input),
  });
}
export async function checkResponse(response: Response) {
  if (response.ok) return;
  const body: Schema["AuthError"] | null = await response.json().catch(() => null);
  const retryAfter = Number(response.headers.get("Retry-After"));
  throw new AuthFailure(
    body?.error?.code ?? "UNKNOWN",
    typeof body?.error?.requestId === "string" ? body.error.requestId : undefined,
    Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
    body?.error?.details?.attemptsLeft === undefined ? undefined : Number(body.error.details.attemptsLeft),
    body?.error?.details,
  );
}
