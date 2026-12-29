"use client";
import { useQuery } from "@tanstack/react-query";
import { type Schema, api } from "../../lib/api";
import { useSession } from "./session";

/** The support tickets counted, for the menu and their own list, and who can have one. */
export function useTicketOverview() {
  const { can } = useSession();
  return useQuery({
    queryKey: ["ticket-overview"],
    queryFn: ({ signal }) => api<Schema["OperatorTicketOverviewResponse"]>("GET", "ticket-overview", { signal }),
    select: ({ data }) => data,
    enabled: can("support.view"),
    refetchInterval: 60_000,
  });
}
