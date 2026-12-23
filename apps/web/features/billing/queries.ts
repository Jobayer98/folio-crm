"use client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { useSession } from "../tenancy/public";
import { billingApi } from "./api";

const key = (identity: string, workspaceId: string) => ["identity", identity, "workspace", workspaceId, "billing"] as const;

/** The banner stays on screen for as long as a tab is open, so its dates are read again now and then. */
const REFRESH_MS = 5 * 60_000;
/** While a payment waits to be confirmed. The server hears from the provider within about 20 seconds. */
const WAITING_MS = 3000;

export function useBilling(workspaceId: string, enabled: boolean, waiting = false) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "state"],
    queryFn: ({ signal }) => billingApi.billing(workspaceId, signal),
    enabled,
    refetchInterval: waiting ? WAITING_MS : REFRESH_MS,
  });
}

export function useInvoices(workspaceId: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "invoices"],
    queryFn: ({ signal }) => billingApi.invoices(workspaceId, signal),
    refetchOnMount: "always",
  });
}

export function usePlans(workspaceId: string) {
  const { identity } = useSession();
  return useQuery({ queryKey: [...key(identity.id, workspaceId), "plans"], queryFn: ({ signal }) => billingApi.plans(signal) });
}

/**
 * Asks for one of the payment provider's pages and goes there. The button stays pending while the browser leaves. The
 * Back button can restore the page exactly as it was left, so then the button is made usable again.
 */
export function useProviderPage<T = void>(ask: (input: T) => Promise<{ url: string }>) {
  const command = useMutation({
    mutationFn: async (input: T) => {
      const { url } = await ask(input);
      window.location.assign(url);
    },
  });
  const { reset } = command;
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) reset();
    };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, [reset]);
  return { ...command, leaving: command.isPending || command.isSuccess };
}
