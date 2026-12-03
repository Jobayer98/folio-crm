import type { components } from "@folio/contracts";

type Schema = components["schemas"];
const messages = new Map([
  ["INVALID_RESET", "This reset link is invalid, expired, or already used."],
  ["INVALID_VERIFICATION", "This verification link is invalid, expired, or already used."],
  ["REGISTRATION_CONFLICT", "Unable to register with these details."],
  ["UNAUTHORIZED", "Unable to authenticate with these credentials."],
  ["FORBIDDEN", "Refresh the page and try again."],
  ["RATE_LIMITED", "Too many attempts. Please wait before trying again."],
  ["UNAVAILABLE", "The service is temporarily unavailable. Please try again."],
  ["INVALID_INPUT", "Check your details and try again."],
]);

export class AuthFailure extends Error {
  constructor(readonly code: string) {
    super(messages.get(code) ?? "Could not complete the request. Please try again.");
  }
}

export function authMessage(error: unknown) {
  if (error instanceof AuthFailure) return error.message;
  if (error instanceof TypeError) return "Check your connection and try again.";
  return "Could not complete the request. Please try again.";
}
export async function submitAuth(
  route: "login" | "refresh" | "logout" | "register" | "verify" | "forgot-password" | "reset-password",
  input: Schema["LoginInput"] | Schema["RegisterInput"] | Schema["VerifyInput"] | Schema["SessionCommand"]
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
  throw new AuthFailure(body?.error?.code ?? "UNKNOWN");
}
