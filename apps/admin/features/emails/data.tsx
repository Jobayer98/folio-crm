"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, Pencil } from "lucide-react";
import { useCallback } from "react";
import { Badge } from "../../components/ui";
import { type Schema, api } from "../../lib/api";

export type Email = Schema["OperatorEmail"];
export type EmailDetail = Schema["OperatorEmailDetail"];
export type EmailText = Schema["OperatorEmailContents"];

export const categoryNames: Record<Email["category"], string> = { ACCOUNT: "Account", SECURITY: "Security", INVITATIONS: "Invitations", SUBSCRIPTIONS: "Subscriptions", TASKS: "Tasks", SUPPORT: "Support" };
export const versionName = (number: number) => (number === 0 ? "Standard text" : `Version ${number}`);

export const EmailBadge = ({ usable, hasDraft }: { usable: boolean; hasDraft: boolean }) =>
  !usable ? (
    <Badge tone="danger" icon={CircleAlert}>
      Not usable
    </Badge>
  ) : hasDraft ? (
    <Badge tone="warning" icon={Pencil}>
      Draft
    </Badge>
  ) : (
    <Badge tone="success" icon={CircleCheck}>
      In use
    </Badge>
  );

export const pathOf = (key: string) => `system-emails/${encodeURIComponent(key)}`;
export const useEmails = () =>
  useQuery({ queryKey: ["emails"], queryFn: ({ signal }) => api<Schema["OperatorEmailListResponse"]>("GET", "system-emails", { signal }), select: ({ data }) => data });
export const useEmail = (key: string, enabled: boolean) =>
  useQuery({ queryKey: ["email", key], queryFn: ({ signal }) => api<Schema["OperatorEmailResponse"]>("GET", pathOf(key), { signal }), select: ({ data }) => data, enabled });

/** Keeps the answer of a change, and brings the list up to date. */
export function useKeep() {
  const client = useQueryClient();
  return useCallback(
    (answer: Schema["OperatorEmailResponse"]) => {
      client.setQueryData(["email", answer.data.key], answer);
      void client.invalidateQueries({ queryKey: ["emails"] });
    },
    [client],
  );
}
