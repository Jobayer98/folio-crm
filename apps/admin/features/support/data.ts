"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { ApiFailure, type Schema, api } from "../../lib/api";

export type Ticket = Schema["OperatorTicketSummary"];
export type TicketDetail = Schema["OperatorTicketDetail"];
type Answer = Schema["OperatorTicketResponse"];
type Change = Omit<Schema["OperatorTicketUpdateInput"], "version">;

const pathOf = (id: string) => `tickets/${encodeURIComponent(id)}`;
export const useTicket = (id: string, enabled: boolean) =>
  useQuery({ queryKey: ["ticket", id], queryFn: ({ signal }) => api<Answer>("GET", pathOf(id), { signal }), select: ({ data }) => data, enabled });

/** Changes a ticket. Afterwards, also after a refusal that says it is not as it was, everything about tickets is read again. */
export function useTicketChange() {
  const client = useQueryClient();
  const refresh = useCallback(() => Promise.all(["table", "ticket", "ticket-overview"].map((name) => client.invalidateQueries({ queryKey: [name] }))), [client]);
  const send = async (id: string, method: "PATCH" | "POST", rest: string, body: object) => {
    try {
      const answer = await api<Answer>(method, `${pathOf(id)}${rest}`, { body });
      client.setQueryData(["ticket", id], answer);
    } catch (error) {
      if (error instanceof ApiFailure && error.status === 409) await refresh();
      throw error;
    }
    void refresh();
  };
  return {
    update: ({ id, version }: Pick<Ticket, "id" | "version">, change: Change) => send(id, "PATCH", "", { version, ...change }),
    write: (id: string, kind: "replies" | "notes", message: string) => send(id, "POST", `/${kind}`, { message }),
  };
}
