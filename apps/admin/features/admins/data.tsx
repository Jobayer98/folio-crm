"use client";
import type { OperatorPermission } from "@folio/contracts/operator-console";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, CircleCheck, Lock, Send, ShieldCheck, ShieldOff } from "lucide-react";
import { useCallback } from "react";
import { Badge } from "../../components/ui";
import { ApiFailure, type Schema, api } from "../../lib/api";
import { relative } from "../../lib/format";

export type Admin = Schema["OperatorSummary"];
export type Role = Schema["OperatorRole"];

export const statuses = {
  ACTIVE: { label: "Active", tone: "success", icon: CircleCheck },
  INVITED: { label: "Invited", tone: "info", icon: Send },
  SUSPENDED: { label: "Suspended", tone: "danger", icon: Ban },
} as const;
export function StatusBadges({ admin: { status, locked } }: { admin: Pick<Admin, "status" | "locked"> }) {
  const { label, tone, icon } = statuses[status];
  return (
    <span className="row-wrap">
      <Badge tone={tone} icon={icon}>
        {label}
      </Badge>
      {locked && (
        <Badge tone="warning" icon={Lock}>
          Locked
        </Badge>
      )}
    </span>
  );
}
export const CodeBadge = ({ on }: { on: boolean }) => (
  <Badge tone={on ? "success" : "warning"} icon={on ? ShieldCheck : ShieldOff}>
    {on ? "On" : "Not set up"}
  </Badge>
);
export const lastActive = (at: string | null) => <span className="nowrap">{at ? relative(at) : "Never"}</span>;

export const useSummary = () => useQuery({ queryKey: ["operators-summary"], queryFn: ({ signal }) => api<Schema["OperatorSummaryResponse"]>("GET", "operators-summary", { signal }) });
export const useRoles = () => useQuery({ queryKey: ["operator-roles"], queryFn: ({ signal }) => api<Schema["OperatorRoleListResponse"]>("GET", "operator-roles", { signal }) });

export const isMissing = (error: unknown) => error instanceof ApiFailure && (error.status === 404 || error.status === 400);

/** Brings everything about administrators up to date, and what the signed-in one may do. */
export function useRefresh() {
  const client = useQueryClient();
  return useCallback(() => Promise.all(["table", "operator", "operators-summary", "operator-roles", "recent-actions", "me"].map((name) => client.invalidateQueries({ queryKey: [name] }))), [client]);
}

/** Whether a role gives nothing that the signed-in administrator lacks; the server refuses the others. */
export const mayGive = (role: Role, can: (permission: OperatorPermission) => boolean) => role.permissions.every(can);
