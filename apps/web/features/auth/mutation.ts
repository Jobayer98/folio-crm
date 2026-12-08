"use client";
import { submitAuth, checkResponse } from "./transport";
import type { components } from "@folio/contracts";
import { QueryClient, useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

type Schema = components["schemas"];
type Action =
  | { route: "forgot-password"; input: Schema["ForgotPasswordInput"] }
  | { route: "reset-password"; input: Schema["ResetPasswordInput"] }
  | { route: "register"; input: Schema["RegisterInput"] }
  | { route: "verify"; input: Schema["VerifyInput"] };
export function useAccountMutation() {
  const [client] = useState(() => new QueryClient());
  const pending = useRef<AbortController | null>(null);
  // Set synchronously on submit, so a second submit in the same render (double click, Enter twice) is ignored
  // instead of aborting and replacing the first request after the server may already have acted on it.
  const inFlight = useRef(false);
  useEffect(
    () => () => {
      pending.current?.abort();
      client.clear();
    },
    [client],
  );
  const mutation = useMutation(
    {
      onSettled: () => {
        inFlight.current = false;
      },
      retry: false,
      networkMode: "always",
      gcTime: 0,
      mutationFn: async (action: Action) => {
        pending.current?.abort();
        pending.current = new AbortController();
        const response = await submitAuth(action.route, action.input, pending.current.signal);
        await checkResponse(response);
        if (action.route === "forgot-password" || action.route === "reset-password") {
          if (response.status !== (action.route === "forgot-password" ? 202 : 204))
            throw new Error("Unexpected response.");
          return;
        }
        const result: Schema["RegisterResponse"] | Schema["VerifyResponse"] = await response.json();
        if (result.data.status !== (action.route === "register" ? "verification_required" : "verified")) {
          throw new Error("Unexpected response. Please try again.");
        }
      },
    },
    client,
  );
  const mutate: typeof mutation.mutate = (action, options) => {
    if (inFlight.current) return;
    inFlight.current = true;
    mutation.mutate(action, options);
  };
  return { ...mutation, mutate };
}
