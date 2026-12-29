"use client";
import { ChevronLeft, CircleAlert, KeyRound, Pencil, RefreshCw, Unplug } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { Toast } from "../../components/shared/toast";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { BackSkeleton, FactsSkeleton, TextSkeleton } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { isRecordId } from "../../lib/record-id";
import { LeadCaptureSection } from "../acquisition/public";
import { formatDay, formatInZone } from "../engagement/public";
import { ApiFailure, failureMessage, failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { integrationsApi, type ConnectionDetail as Detail } from "./api";
import { HiddenPage } from "../../components/shared/hidden-page";
import { abilityText, lastDayText, reasonText, statusLabel } from "./labels";
import { DeliveriesSection } from "./deliveries";
import { CopyField } from "../../components/shared/copy-field";
import { useConnection } from "./queries";
import { DisconnectDialog, useStartConnect } from "./oauth-actions";
import { RenameDialog, RotateSecretDialog } from "./webhook-dialogs";

const card = "grid min-w-0 gap-4 rounded-surface border border-border-subtle bg-surface p-5";

export function ConnectionSkeleton() {
  return (
    <div className="grid max-w-content min-w-0 gap-6" aria-hidden="true">
      <BackSkeleton label="Integrations" />
      <div className="grid gap-1">
        <TextSkeleton line="h-7" className="w-56" />
        <TextSkeleton line="h-4" className="w-72" />
      </div>
      <FactsSkeleton title="Health" labels={["Last 24 hours", "Last success", "Last error"]} />
      <FactsSkeleton title="Details" labels={["Provider", "Created by", "May", "Can read"]} />
    </div>
  );
}

/** One connection: its state, how to send to it, and what it may do. Changes arrive with the commands that make them. */
export function ConnectionDetail() {
  const workspaceId = useWorkspaceId();
  const { connectionId } = useParams<{ connectionId: string }>();
  const membership = useMembership(workspaceId);
  const allowed = Boolean(membership.data?.permissions.includes("integrations.read"));
  const settings = useWorkspaceSettings(workspaceId);
  const connection = useConnection(workspaceId, connectionId, allowed);
  const canManage = Boolean(membership.data?.permissions.includes("integrations.manage"));
  const captures = Boolean(membership.data?.modules.includes("lead_capture"));
  const [dialog, setDialog] = useState<"rename" | "rotate" | "disconnect" | null>(null);
  const reauthorize = useStartConnect();
  const [toast, setToast] = useState<string | null>(null);

  const back = (
    <Link href={`/w/${workspaceId}/settings/integrations`} className="inline-flex items-center gap-1 text-sm font-medium no-underline">
      <ChevronLeft className="size-4" aria-hidden="true" />
      Integrations
    </Link>
  );
  if (membership.data && !allowed) return <HiddenPage />;
  const missing = !isRecordId(connectionId) || (connection.error instanceof ApiFailure && connection.error.status === 404);
  if (missing) {
    return (
      <div className="grid max-w-content gap-6">
        {back}
        <HiddenPage />
      </div>
    );
  }
  const failed = [membership, connection].find((query) => failureScope(query) === "load");
  if (failed) {
    return (
      <div className="grid max-w-content gap-6">
        {back}
        <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />
      </div>
    );
  }
  const zone = settings.data?.timezone;
  if (!connection.data || !zone) {
    return (
      <div aria-busy="true">
        <LoadingStatus label="Loading the connection" />
        <ConnectionSkeleton />
      </div>
    );
  }
  const data = connection.data;
  const status = statusLabel[data.status];
  return (
    <div className="grid max-w-content min-w-0 gap-6">
      {back}
      {failureScope(connection) === "refresh" && <RefreshFailure requestId={failureReference(connection.error)} onRetry={() => void connection.refetch()} />}
      <header className="flex flex-wrap items-start gap-3">
        <div className="grid min-w-0 flex-1 basis-64 gap-1">
          <h2 className="m-0 flex flex-wrap items-center gap-2 text-lg font-semibold text-ink [overflow-wrap:anywhere]">
            {data.displayName}
            <Badge tone={status.tone}>{status.label}</Badge>
          </h2>
          <p className="m-0 text-sm text-ink-muted">
            {data.providerName}, created {formatDay(data.createdAt, zone)} by {data.createdBy.name}
          </p>
        </div>
        {canManage && data.status !== "REVOKED" && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" onClick={() => setDialog("rename")}>
              <Pencil aria-hidden="true" />
              Rename
            </Button>
            {data.authKind === "SHARED_SECRET" && data.intakePath && (
              <Button size="sm" onClick={() => setDialog("rotate")}>
                <RefreshCw aria-hidden="true" />
                Rotate secret
              </Button>
            )}
            {data.authKind === "OAUTH2" && (
              <Button
                size="sm"
                variant={data.status === "NEEDS_REAUTH" ? "primary" : "secondary"}
                pending={reauthorize.isPending}
                pendingLabel="Opening…"
                onClick={() => reauthorize.mutate(() => integrationsApi.reauthorize(workspaceId, data.id, { expectedVersion: data.version }))}
              >
                <KeyRound aria-hidden="true" />
                Reauthorize
              </Button>
            )}
            <Button size="sm" variant="ghost" className="text-danger" onClick={() => setDialog("disconnect")}>
              <Unplug aria-hidden="true" />
              Disconnect
            </Button>
          </div>
        )}
      </header>
      {reauthorize.error && <ErrorState message={failureMessage(reauthorize.error)} requestId={failureReference(reauthorize.error)} />}
      <StatusBanner data={data} zone={zone} />
      <section aria-labelledby="health-title" className={card}>
        <h3 id="health-title" className="m-0 text-sm font-semibold text-ink">
          Health
        </h3>
        <dl className="m-0 grid gap-x-6 gap-y-4 md:grid-cols-2">
          <Fact label="Last 24 hours">{lastDayText(data.last24Hours)}</Fact>
          <Fact label="Last success">{data.lastSuccessAt ? formatInZone(data.lastSuccessAt, zone) : "Nothing received yet"}</Fact>
          <Fact label="Last error">
            {data.lastErrorAt ? (
              <>
                {formatInZone(data.lastErrorAt, zone)}
                <span className="block text-ink-muted">{reasonText(data.lastErrorCode)}</span>
              </>
            ) : (
              "None"
            )}
          </Fact>
        </dl>
      </section>
      {data.intakePath && data.status !== "REVOKED" && captures && (
        <LeadCaptureSection connectionId={data.id} connectionReceiving={data.status === "ACTIVE"} canManage={canManage} zone={zone} onDone={setToast} />
      )}
      {data.intakePath && captures && <Intake path={data.intakePath} />}
      <DeliveriesSection connectionId={data.id} zone={zone} canManage={canManage} onDone={setToast} />
      <section aria-labelledby="details-title" className={card}>
        <h3 id="details-title" className="m-0 text-sm font-semibold text-ink">
          Details
        </h3>
        <dl className="m-0 grid gap-x-6 gap-y-4 md:grid-cols-2">
          <Fact label="Provider">{data.providerName}</Fact>
          {data.externalAccountName && <Fact label="Account">{data.externalAccountName}</Fact>}
          <Fact label={data.scope === "PERSONAL" ? "Personal mailbox of" : "Created by"}>{data.createdBy.name}</Fact>
          <Fact label="Connected on">{formatDay(data.createdAt, zone)}</Fact>
          <Fact label="May">{abilityText(data.ceiling)}</Fact>
          <Fact label="Can read">Nothing in the workspace</Fact>
          {data.grantedScopes.length > 0 && <Fact label="Access granted">{data.grantedScopes.join(", ")}</Fact>}
          {data.revokedAt && <Fact label="Disconnected">{formatInZone(data.revokedAt, zone)}</Fact>}
        </dl>
      </section>
      <RenameDialog key={`rename-${data.version}`} connection={data} open={dialog === "rename"} onOpenChange={(open) => setDialog(open ? "rename" : null)} onDone={setToast} />
      {/* Not keyed on the version: the refresh after a rotation must not remount it while the new secret is shown. */}
      <RotateSecretDialog
        connection={data}
        open={dialog === "rotate"}
        onOpenChange={(open) => setDialog(open ? "rotate" : null)}
        onDone={setToast}
        zoneFormat={(iso) => formatInZone(iso, zone)}
      />
      {/* Not keyed on the version: the refresh after disconnecting would remount it before it reports success. */}
      <DisconnectDialog
        connection={data}
        open={dialog === "disconnect"}
        onOpenChange={(open) => setDialog(open ? "disconnect" : null)}
        onDone={setToast}
      />
      <Toast message={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

function StatusBanner({ data, zone }: { data: Detail; zone: string }) {
  if (data.status === "ACTIVE") return null;
  const text =
    data.status === "REVOKED"
      ? `Disconnected${data.revokedAt ? ` on ${formatDay(data.revokedAt, zone)}` : ""}. Nothing is received, and its tokens were removed.`
      : data.status === "SUSPENDED"
        ? "Suspended with the workspace. Nothing is received until it is active again."
        : (reasonText(data.statusReason ?? data.lastErrorCode) ?? "New leads may not be arriving.");
  const warning = data.status === "ERROR" || data.status === "NEEDS_REAUTH";
  return (
    <div
      role="status"
      className={`flex items-start gap-3 rounded-surface border px-4 py-3 text-sm ${warning ? "border-warning/30 bg-warning-tint" : "border-border-subtle bg-surface-subtle"}`}
    >
      <CircleAlert className={`mt-0.5 size-4 shrink-0 ${warning ? "text-warning" : "text-ink-subtle"}`} aria-hidden="true" />
      <span className="text-ink">{text}</span>
    </div>
  );
}

/** The address deliveries go to, on this server, and how to sign them (Integrations §G). Not a secret. */
function Intake({ path }: { path: string }) {
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  return (
    <section aria-labelledby="intake-title" className={card}>
      <div className="grid gap-0.5">
        <h3 id="intake-title" className="m-0 text-sm font-semibold text-ink">
          Intake
        </h3>
        <p className="m-0 text-sm text-ink-muted">
          Send each enquiry as JSON to this address, signed with the secret stored when the webhook was created. Requests older than 5 minutes are
          refused.
        </p>
      </div>
      <CopyField id="intake-address" label="Address" value={`${origin}${path}`} />
      <div className="grid gap-1.5">
        <span className="text-meta font-medium text-ink">Request format</span>
        <pre className="m-0 overflow-x-auto rounded-control bg-surface-subtle p-3 font-mono text-xs whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
          {`POST ${path}
Content-Type: application/json
Folio-Timestamp: <Unix seconds>
Folio-Delivery-Id: <your ID, optional>
Folio-Signature: v1=<hex HMAC-SHA256(secret, "<timestamp>." + body)>`}
        </pre>
      </div>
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
