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
}
