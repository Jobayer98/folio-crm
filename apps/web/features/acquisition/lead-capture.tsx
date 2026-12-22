"use client";
import type { MappingRule } from "@folio/contracts/acquisition";
import { CircleAlert, FlaskConical, Pause, Pencil, Play, Settings2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { TextSkeleton } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { formatDay } from "../engagement/public";
import { usePickList } from "../customization/public";
import { failureMessage, failureReference, failureScope, useWorkspaceId } from "../tenancy/public";
import { acquisitionApi, type CaptureSourceDetail } from "./api";
import { captureFailure, cleanUpText, sourceStatusLabel, targetLabel } from "./labels";
import { MappingDialog } from "./mapping-dialog";
import { useCaptureCommand, useConnectionSource } from "./queries";
import { RecentSubmissions } from "./submissions";
import { SourceDialog } from "./source-dialog";
import { TestDialog } from "./test-panel";

const card = "grid min-w-0 gap-4 rounded-surface border border-border-subtle bg-surface p-5";

type Dialogs = "setup" | "settings" | "mapping" | "test" | "archive" | null;

const attentionText: Record<string, string> = {
  ASSIGNEE_INACTIVE: "The member new leads go to was deactivated. Choose someone else, or Nobody, in the settings.",
  MAPPING_REJECTS: "Many recent enquiries were rejected. Check the mapping against what your form sends.",
};

/**
 * The connection's lead capture (Acquisition §J): its status and the actions that move it, where leads go, and the
 * mapping in words. Shown for connections with their own intake address; members without `integrations.manage` read
 * it only.
 */
export function LeadCaptureSection({
  connectionId,
  connectionReceiving,
  canManage,
  zone,
  onDone,
}: {
  connectionId: string;
  /** Whether the connection is ACTIVE: a source can only be activated on a receiving connection. */
  connectionReceiving: boolean;
  canManage: boolean;
  zone: string;
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  const query = useConnectionSource(workspaceId, connectionId, true);
  const leadSources = usePickList(workspaceId, "LEAD_SOURCE");
  const [dialog, setDialog] = useState<Dialogs>(null);
  const move = useCaptureCommand(workspaceId, ({ source, action }: { source: CaptureSourceDetail; action: "activate" | "pause" | "archive" }) =>
    acquisitionApi.move(workspaceId, source.id, action, source.version),
  );
  const heading = (
    <div className="grid gap-0.5">
      <h3 id="capture-title" className="m-0 text-sm font-semibold text-ink">
        Lead capture
      </h3>
      <p className="m-0 text-sm text-ink-muted">Each enquiry becomes a lead with these settings. Leads start as New, like a lead typed by hand.</p>
    </div>
  );
  const openDialog = (next: Dialogs) => (open: boolean) => setDialog(open ? next : null);

  if (failureScope(query) === "load") {
    return (
      <section aria-labelledby="capture-title" className={card}>
        {heading}
        <ErrorState message={failureMessage(query.error)} requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />
      </section>
    );
  }
  if (query.data === undefined) {
    return (
      <section aria-labelledby="capture-title" className={card} aria-busy="true">
        {heading}
        <LoadingStatus label="Loading lead capture" />
        <div className="grid gap-2" aria-hidden="true">
          <TextSkeleton line="h-5" className="w-40" />
          <TextSkeleton line="h-4" className="w-64" />
          <TextSkeleton line="h-4" className="w-56" />
        </div>
      </section>
    );
  }
  const source = query.data;
  if (!source) {
    return (
      <section aria-labelledby="capture-title" className={card}>
        {heading}
        <div className="grid justify-items-start gap-3 rounded-control bg-surface-subtle p-4">
          <p className="m-0 text-sm text-ink">
            Lead capture is not set up. Enquiries sent to this webhook are received but create no leads.
          </p>
          {canManage && connectionReceiving && (
            <Button size="sm" variant="primary" onClick={() => setDialog("setup")}>
              Set up lead capture
            </Button>
          )}
        </div>
        <SourceDialog connectionId={connectionId} open={dialog === "setup"} onOpenChange={openDialog("setup")} onDone={onDone} />
      </section>
    );
  }

  const status = sourceStatusLabel[source.status] ?? { label: source.status, tone: "neutral" as const };
  const rules = (source.mapping?.rules ?? []) as MappingRule[];
  const blocked = !source.mappingComplete
    ? "Map a last name and an email or phone before activating."
    : !connectionReceiving
      ? "The connection is not receiving. Reconnect it first."
      : null;
  const run = (action: "activate" | "pause" | "archive", message: string) =>
    move.mutate(
      { source, action },
      {
        onSuccess: () => {
          onDone(message);
          setDialog(null);
        },
      },
    );
  const actionFailure = move.error && dialog !== "archive" ? move.error : null;
  return (
    <section aria-labelledby="capture-title" className={card}>
      {failureScope(query) === "refresh" && <RefreshFailure requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />}
      {heading}
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={status.tone}>{status.label}</Badge>
        <span className="text-sm text-ink-muted">
          {source.mapping ? `Mapping version ${source.mapping.version}, saved ${formatDay(source.mapping.createdAt, zone)}` : "No mapping yet"}
        </span>
        {canManage && (
          <div className="flex flex-1 flex-wrap justify-end gap-2">
            {(source.status === "DRAFT" || source.status === "PAUSED") && (
              <Button
                size="sm"
                variant="primary"
                disabled={blocked !== null}
                aria-describedby={blocked ? "capture-blocked" : undefined}
                pending={move.isPending && move.variables?.action === "activate"}
                pendingLabel={source.status === "PAUSED" ? "Resuming…" : "Activating…"}
                onClick={() => run("activate", source.status === "PAUSED" ? "Lead capture resumed" : "Lead capture is active")}
              >
                <Play aria-hidden="true" />
                {source.status === "PAUSED" ? "Resume" : "Activate"}
              </Button>
            )}
            {source.status === "ACTIVE" && (
              <Button
                size="sm"
                pending={move.isPending && move.variables?.action === "pause"}
                pendingLabel="Pausing…"
                onClick={() => run("pause", "Lead capture paused. Enquiries create no leads until you resume.")}
              >
                <Pause aria-hidden="true" />
                Pause
              </Button>
            )}
            <Button size="sm" variant="ghost" className="text-danger" disabled={move.isPending} onClick={() => setDialog("archive")}>
              Archive
            </Button>
          </div>
        )}
      </div>
      {canManage && blocked && (source.status === "DRAFT" || source.status === "PAUSED") && (
        <p id="capture-blocked" className="m-0 text-sm text-ink-muted">
          {blocked}
        </p>
      )}
      {actionFailure && <ErrorState message={captureFailure(actionFailure)} requestId={failureReference(actionFailure)} />}
      {source.attentionCode && (
        <div role="status" className="flex items-start gap-3 rounded-surface border border-warning/30 bg-warning-tint px-4 py-3 text-sm">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <span className="text-ink">{attentionText[source.attentionCode] ?? "Lead capture needs attention."}</span>
        </div>
      )}
      <dl className="m-0 grid gap-x-6 gap-y-4 md:grid-cols-3">
        <Fact label="Name">{source.displayName}</Fact>
        <Fact label="Lead source">{leadSources.label(source.leadSource)}</Fact>
        <Fact label="New leads go to">{source.defaultOwner?.name ?? "Nobody (unassigned)"}</Fact>
      </dl>
      {rules.length > 0 ? (
        <div className="min-w-0 overflow-x-auto rounded-control border border-border-subtle">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">The mapping: which incoming field fills each Folio field</caption>
            <thead className="bg-surface-subtle text-xs text-ink-subtle">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Incoming field
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Folio field
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Clean-up
                </th>
              </tr>
            </thead>
            <tbody>
              {rules.map((rule) => (
                <tr key={rule.to} className="border-t border-border-subtle align-top">
                  <td className="px-3 py-2 font-mono text-xs [overflow-wrap:anywhere]">{rule.from}</td>
                  <td className="px-3 py-2">{targetLabel(rule.to)}</td>
                  <td className="px-3 py-2 text-ink-muted">{cleanUpText(rule)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="m-0 rounded-control bg-surface-subtle p-4 text-sm text-ink">
          No fields are mapped yet. Map at least a last name and an email or phone, then activate.
        </p>
      )}
      {canManage && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setDialog("mapping")}>
            <Pencil aria-hidden="true" />
            Edit mapping
          </Button>
          {rules.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setDialog("test")}>
              <FlaskConical aria-hidden="true" />
              Test mapping
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setDialog("settings")}>
            <Settings2 aria-hidden="true" />
            Settings
          </Button>
        </div>
      )}
      {source.status !== "DRAFT" && <RecentSubmissions sourceId={source.id} zone={zone} />}
      {/* Mounted only while open, so each opening starts from what is saved; never keyed on the version, which would
          remount it on the refresh after saving, before it reports success. */}
      {dialog === "mapping" && <MappingDialog source={source} open onOpenChange={openDialog("mapping")} onDone={onDone} />}
      {dialog === "settings" && (
        <SourceDialog connectionId={connectionId} source={source} open onOpenChange={openDialog("settings")} onDone={onDone} />
      )}
      <TestDialog sourceId={source.id} rules={rules} ownerName={source.defaultOwner?.name ?? null} open={dialog === "test"} onOpenChange={openDialog("test")} />
      <ConfirmDialog
        open={dialog === "archive"}
        onOpenChange={(open) => {
          setDialog(open ? "archive" : null);
          if (!open) move.reset();
        }}
        title={`Archive ${source.displayName}?`}
        description="Enquiries to this webhook stop creating leads, and this can't be undone. Leads it already created stay. You can set up lead capture again afterwards."
        confirmLabel="Archive"
        pendingLabel="Archiving…"
        pending={move.isPending}
        error={move.error && dialog === "archive" ? { message: captureFailure(move.error), requestId: failureReference(move.error) } : null}
        onConfirm={() => run("archive", `${source.displayName} archived`)}
      />
    </section>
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
