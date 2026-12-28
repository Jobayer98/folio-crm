"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { useToast } from "../../components/overlays";
import { ApiFailure, type Schema, api } from "../../lib/api";
import { type Subscription, type SubscriptionDetail, useRefresh } from "./data";

/** Whether the server said that nothing happened. Without its answer the change may have been made. */
const isRefusal = (error: unknown) => error instanceof ApiFailure && (error.status < 500 || error.code === "PAYMENT_PROVIDER_UNAVAILABLE");

/** Sends a change of one subscription. Sent again after a lost answer, the same ID makes it only once. */
export function useCommand({ businessId }: Subscription) {
  const client = useQueryClient();
  const refresh = useRefresh();
  const requestId = useRef<string>(undefined);
  return async (path: string, body: Record<string, unknown> = {}): Promise<SubscriptionDetail> => {
    requestId.current ??= crypto.randomUUID();
    try {
      const answer = await api<Schema["OperatorSubscriptionResponse"]>("POST", `subscriptions/${businessId}/${path}`, { body: { requestId: requestId.current, ...body } });
      // The answer is the subscription as it is now, so its page does not have to ask before it shows it.
      client.setQueryData(["subscription", businessId], answer);
      void refresh();
      return answer.data;
    } catch (error) {
      if (isRefusal(error)) {
        requestId.current = undefined;
        await refresh();
      }
      throw error;
    }
  };
}

/** Says what happened, or that Stripe has not confirmed it yet. */
export function useOutcome() {
  const toast = useToast();
  return ({ pending, events }: SubscriptionDetail, title: string, detail?: string) => {
    if (pending) toast("Stripe has not confirmed this yet", { tone: "info", detail: "The result appears here by itself. There is no need to send it again." });
    else if (events[0]?.state === "FAILED") toast("This was not done", { tone: "danger", detail: "Stripe did not carry it out. The timeline says why." });
    else toast(title, detail ? { detail } : {});
  };
}
