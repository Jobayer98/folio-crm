"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type Schema, api } from "../../lib/api";

export type Settings = Schema["OperatorSettings"];
type Answer = Schema["OperatorSettingsResponse"];
const queryKey = ["settings"];
const TESTING_MS = 3000;

/** Asks again while a test email is on its way, because the workers send it. */
export const useSettings = (enabled: boolean) =>
  useQuery({
    queryKey,
    queryFn: ({ signal }) => api<Answer>("GET", "settings", { signal }),
    select: ({ data }) => data,
    enabled,
    refetchInterval: ({ state }) => (state.data?.data.email.test?.state === "TESTING" ? TESTING_MS : false),
  });

export function useKeep() {
  const client = useQueryClient();
  return async (answer: Answer) => {
    // An older answer still on its way must not replace this one.
    await client.cancelQueries({ queryKey });
    client.setQueryData(queryKey, answer);
  };
}
