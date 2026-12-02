"use client";
import type { components } from "@folio/contracts";
import { QueryClient, useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

type Schema = components["schemas"];
type Action =
  | { route: "register"; input: Schema["RegisterInput"] }
  | { route: "verify"; input: Schema["VerifyInput"] };
export function useAccountMutation() {
  const [client] = useState(() => new QueryClient());
  const pending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
      client.clear();
    },
    [client],
  );
  return useMutation(
    {
      retry: false,
      gcTime: 0,
      mutationFn: async (action: Action) => {
        pending.current?.abort();
        pending.current = new AbortController();
        const options = { signal: pending.current.signal, cache: "no-store" as const };
        const csrf = await fetch("/api/v1/auth/csrf", options);
        if (!csrf.ok) throw new Error("Could not start the request. Please try again.");
        const proof: Schema["CsrfResponse"] = await csrf.json();
        const response = await fetch(`/api/v1/auth/${action.route}`, {
          ...options,
          method: "POST",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": proof.data.token },
          body: JSON.stringify(action.input),
        });
        if (!response.ok) {
          const body: Schema["AuthError"] | null = await response.json().catch(() => null);
          throw new Error(body?.error?.message ?? "Could not complete the request. Please try again.");
        }
        const result: Schema["RegisterResponse"] | Schema["VerifyResponse"] = await response.json();
        if (result.data.status !== (action.route === "register" ? "verification_required" : "verified")) {
          throw new Error("Unexpected response. Please try again.");
        }
      },
    },
    client,
  );
}
