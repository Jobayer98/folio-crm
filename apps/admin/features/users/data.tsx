"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MailCheck, MailQuestion } from "lucide-react";
import { useCallback } from "react";
import { Badge, type Tone } from "../../components/ui";
import { type Schema, api } from "../../lib/api";

export type User = Schema["OperatorUserSummary"];
export type UserDetail = Schema["OperatorUser"];
export type SecurityEvent = Schema["OperatorUserSecurityEvent"];

export const VerifiedBadge = ({ verified }: { verified: boolean }) => (
  <Badge tone={verified ? "success" : "warning"} icon={verified ? MailCheck : MailQuestion}>
    {verified ? "Verified" : "Not verified"}
  </Badge>
);

export const eventLabels: Record<SecurityEvent["kind"], { label: string; tone: Tone }> = {
  SIGNED_IN: { label: "Signed in", tone: "success" },
  SIGN_IN_FAILED: { label: "Wrong password", tone: "warning" },
  SIGN_IN_REFUSED: { label: "Right password, but sign-in was closed", tone: "warning" },
  LOCKED: { label: "Locked after 8 failed sign-ins", tone: "danger" },
  UNLOCKED: { label: "Unlocked", tone: "success" },
  SIGNED_OUT: { label: "Signed out", tone: "neutral" },
  SESSION_REPLAYED: { label: "An old session was used again, so it was ended", tone: "danger" },
  SESSION_ENDED: { label: "Session ended by an administrator", tone: "warning" },
  SESSIONS_ENDED: { label: "All sessions ended by an administrator", tone: "warning" },
  PASSWORD_RESET_REQUESTED: { label: "Password reset requested", tone: "neutral" },
  PASSWORD_RESET: { label: "Password reset by email", tone: "warning" },
  EMAIL_VERIFIED: { label: "Email verified", tone: "success" },
  DISABLED: { label: "Disabled by an administrator", tone: "danger" },
  ENABLED: { label: "Enabled by an administrator", tone: "success" },
  MFA_ENABLED: { label: "Two-step sign-in turned on", tone: "success" },
  MFA_DISABLED: { label: "Two-step sign-in turned off", tone: "warning" },
  MFA_RECOVERY_USED: { label: "Signed in with a recovery code", tone: "warning" },
  MFA_CODES_REPLACED: { label: "New recovery codes made", tone: "neutral" },
};

export const useSummary = () => useQuery({ queryKey: ["users-summary"], queryFn: ({ signal }) => api<Schema["OperatorUserCountsResponse"]>("GET", "users-summary", { signal }) });

/** Brings everything about users up to date after a change. */
export function useRefresh() {
  const client = useQueryClient();
  return useCallback(() => Promise.all(["table", "user", "users-summary", "recent-actions"].map((name) => client.invalidateQueries({ queryKey: [name] }))), [client]);
}
