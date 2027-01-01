"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { ApiFailure, type Schema, api } from "../../lib/api";

export type AccessSummary = Schema["OperatorAccessRequestSummary"];
export type AccessDetail = Schema["OperatorAccessRequest"];
export type AccessView = Schema["OperatorAccessView"];
export type Scope = AccessDetail["scopes"][number];
type Answer = Schema["OperatorAccessRequestResponse"];

const pathOf = (id: string) => `access-requests/${encodeURIComponent(id)}`;
const REFRESH_MS = 30_000;
const isOpen = (state: AccessSummary["state"]) => state === "PENDING_APPROVAL" || state === "ACTIVE";

/** While an Owner can still answer or end it, the page looks again by itself. */
export const useAccessRequest = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: ["access-request", id],
    queryFn: ({ signal }) => api<Answer>("GET", pathOf(id), { signal }),
    select: ({ data }) => data,
    enabled,
    refetchInterval: ({ state }) => (state.data && isOpen(state.data.data.state) ? REFRESH_MS : false),
  });

/** Changes to requests. Afterwards, also after a refusal that says it is not as it was, everything about them is read again. */
export function useAccessChange() {
  const client = useQueryClient();
  const refresh = useCallback(() => Promise.all(["table", "access-request", "overview"].map((name) => client.invalidateQueries({ queryKey: [name] }))), [client]);
  const send = async <T,>(path: string, body: object): Promise<T> => {
    try {
      return await api<T>("POST", path, { body });
    } catch (error) {
      if (error instanceof ApiFailure && (error.status === 409 || error.status === 403)) await refresh();
      throw error;
    }
  };
  const change = async (path: string, body: object = {}) => {
    const answer = await send<Answer>(path, body);
    client.setQueryData(["access-request", answer.data.id], answer);
    void refresh();
    return answer.data;
  };
  return {
    request: (input: Schema["OperatorAccessRequestInput"]) => change("access-requests", input),
    withdraw: (id: string) => change(`${pathOf(id)}/withdraw`),
    end: (id: string) => change(`${pathOf(id)}/end`),
    view: async (id: string, scope: Scope) => {
      const { data } = await send<Schema["OperatorAccessViewResponse"]>(`${pathOf(id)}/views`, { scope });
      void refresh();
      return data;
    },
  };
}
