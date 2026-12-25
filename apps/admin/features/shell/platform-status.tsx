"use client";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { states } from "../../components/health-state";
import { Tip } from "../../components/overlays";
import { type Schema, api } from "../../lib/api";
import { plural } from "../../lib/format";
import { useSession } from "./session";

/** How the platform is, for the bar and the sidebar of every page. */
export function usePlatformStatus() {
  const { can } = useSession();
  return useQuery({
    queryKey: ["platform-status"],
    queryFn: ({ signal }) => api<Schema["OperatorPlatformStatusResponse"]>("GET", "platform-status", { signal }),
    enabled: can("operations.view"),
    refetchInterval: 60_000,
  });
}

export function StatusLink() {
  const { can } = useSession();
  const { data, isError } = usePlatformStatus();
  if (!can("operations.view")) return null;
  const status = data?.data;
  // An answer of a minute ago that could not be repeated is no longer known to be true.
  const known = status && !isError ? states[status.status] : undefined;
  const text = known?.label ?? (isError ? "Status unknown" : "Checking…");
  const incidents = status?.openIncidents ? `, ${plural(status.openIncidents, "open incident")}` : "";
  return (
    <Tip text={`System status: ${text}${incidents}`}>
      <Link className="sys-status" href="/health" aria-label={`System status: ${text}${incidents}`}>
        <span className="dot" data-tone={known?.tone} />
        <span>{text}</span>
      </Link>
    </Tip>
  );
}
