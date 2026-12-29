"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import type { ReactNode } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { TextSkeleton } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { formatInZone } from "../engagement/public";
import { ApiFailure, failureMessage, failureReference, useModule, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import type { LeadCaptureHistoryItem } from "./api";
import { targetLabel } from "./labels";
import { useLeadHistory } from "./queries";

const card = "grid min-w-0 gap-4 rounded-surface border border-border-subtle bg-surface p-5";

/**
 * How this lead arrived (Acquisition §J): source, times, campaign details and the possible duplicates the viewer can
 * see. Shown only for a lead that came through lead capture; nothing for one typed by hand.
 */
export function LeadArrivalPanel() {
  const workspaceId = useWorkspaceId();
  const { leadId } = useParams<{ leadId: string }>();
  const open = useModule(workspaceId, "lead_capture");
  const history = useLeadHistory(workspaceId, leadId, open);
  const settings = useWorkspaceSettings(workspaceId);
  const heading = (
    <h2 id="lead-arrival" className="m-0 text-sm font-semibold">
      How this lead arrived
    </h2>
  );
  if (!open) return null;
  // A hidden or missing lead is the page's to report.
  if (history.error instanceof ApiFailure && history.error.status === 404) return null;
  if (history.error && !history.data) {
    return (
      <section aria-labelledby="lead-arrival" className={card}>
        {heading}
        <ErrorState message={failureMessage(history.error)} requestId={failureReference(history.error)} onRetry={() => void history.refetch()} />
      </section>
    );
  }
  const zone = settings.data?.timezone;
  if (!history.data || !zone) {
    return (
      <section aria-labelledby="lead-arrival" className={card} aria-busy="true">
        {heading}
        <LoadingStatus label="Loading how this lead arrived" />
        <div className="grid gap-2" aria-hidden="true">
          <TextSkeleton line="h-4" className="w-40" />
          <TextSkeleton line="h-4" className="w-56" />
        </div>
      </section>
    );
  }
  if (history.data.length === 0) return null;
  return (
    <section aria-labelledby="lead-arrival" className={card}>
      {heading}
      {history.data.map((item) => (
        <Arrival key={item.id} item={item} zone={zone} workspaceId={workspaceId} />
      ))}
    </section>
  );
}

function Arrival({ item, zone, workspaceId }: { item: LeadCaptureHistoryItem; zone: string; workspaceId: string }) {
  const attribution = Object.entries(item.attribution);
  const duplicates = [
    ...item.duplicateLeads.map((record) => ({ ...record, href: `/w/${workspaceId}/leads/${record.id}`, kind: "Lead" })),
    ...item.duplicateContacts.map((record) => ({ ...record, href: `/w/${workspaceId}/contacts/${record.id}`, kind: "Contact" })),
  ];
  return (
    <div className="grid min-w-0 gap-4">
      {item.isTest && (
        <div>
          <Badge tone="info">Test lead from {item.providerName}</Badge>
        </div>
      )}
      <dl className="m-0 grid gap-x-6 gap-y-4 md:grid-cols-2 xl:grid-cols-1">
        <Fact label="Source">
          {item.sourceName}
          <span className="block text-ink-muted">{item.providerName}</span>
        </Fact>
        <Fact label="Received">{formatInZone(item.receivedAt, zone)}</Fact>
        {item.submittedAt && <Fact label="Sent">{formatInZone(item.submittedAt, zone)}</Fact>}
        {attribution.map(([name, value]) => (
          <Fact key={name} label={targetLabel(`attribution.${name}`)}>
            {value}
          </Fact>
        ))}
      </dl>
      {duplicates.length > 0 && (
        <div className="grid gap-1.5">
          <h3 className="m-0 text-meta font-medium text-ink">Possible duplicates</h3>
          <p className="m-0 text-sm text-ink-muted">Same email or phone. Nothing was merged.</p>
          <ul className="m-0 grid gap-1 p-0 text-sm">
            {duplicates.map((record) => (
              <li key={record.id} className="flex min-w-0 list-none flex-wrap items-baseline gap-2">
                <Link href={record.href} className="[overflow-wrap:anywhere]">
                  {record.name}
                </Link>
                <span className="text-xs text-ink-subtle">{record.kind}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-subtle">{label}</dt>
      <dd className="m-0 mt-1 text-sm text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}
