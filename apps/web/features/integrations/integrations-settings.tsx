"use client";
import { CircleAlert, Globe, Link2, Plus } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useMemo, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { SearchInput } from "../../components/shared/search-input";
import { TableSkeleton } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { FormsSection } from "../acquisition/public";
import { formatInZone } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { integrationsApi, type Connection, type Provider } from "./api";
import { HiddenPage } from "../../components/shared/hidden-page";
import { categoryLabel, monogram, providerHint, reasonText, statusLabel } from "./labels";
import { useConnections, useProviders } from "./queries";
import { ReturnBanner, useStartConnect } from "./oauth-actions";
import { CreateWebhookDialog } from "./webhook-dialogs";

export const integrationsDescription = "Connect the places your leads come from. Only owners and admins see this.";

const providerColumns = [
  { label: "Provider", cell: "titleAndDetail" },
  { label: "Type", className: "hidden md:table-cell" },
  { label: "Status", cell: "badge" },
] as const;
const connectionColumns = [
  { label: "Connection", cell: "titleAndDetail" },
  { label: "Status", cell: "badge" },
  { label: "Activity", className: "hidden md:table-cell" },
  { label: "Connected by", cell: "person", className: "hidden md:table-cell" },
] as const;

/** The two tables, in their places, before the first answer. */
export function IntegrationsSkeleton() {
  return (
    <div className="grid min-w-0 gap-8">
      <section className="grid min-w-0 gap-3">
        <h2 className="m-0 text-base font-semibold text-ink">Providers</h2>
        <TableSkeleton columns={providerColumns} rows={2} />
      </section>
      <section className="grid min-w-0 gap-3">
        <h2 className="m-0 text-base font-semibold text-ink">Connections</h2>
        <TableSkeleton columns={connectionColumns} rows={3} />
      </section>
    </div>
  );
}

/** Settings → Integrations: the providers this server offers and the workspace's connections (BR-INT-001, 002). */
export function IntegrationsSettings() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const allowed = Boolean(membership.data?.permissions.includes("integrations.read"));
  const settings = useWorkspaceSettings(workspaceId);
  const providers = useProviders(workspaceId, allowed);
  const connections = useConnections(workspaceId, allowed);
  const canManage = Boolean(membership.data?.permissions.includes("integrations.manage"));
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const connect = useStartConnect();
  const [connecting, setConnecting] = useState<string | null>(null);

  if (membership.data && !allowed) return <HiddenPage />;
  const zone = settings.data?.timezone;
  const failed = [membership, providers, connections].find((query) => failureScope(query) === "load");
  const rows = connections.data?.pages.flatMap((page) => page.data) ?? [];
  const attention = rows.filter((row) => row.status === "ERROR" || row.status === "NEEDS_REAUTH");
  const refreshFailed = [providers, connections].find((query) => failureScope(query) === "refresh");

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader level={2} title="Integrations" description={integrationsDescription} />
      <ReturnBanner />
      {failed ? (
        <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />
      ) : !providers.data || !connections.data || !zone ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading integrations" />
          <IntegrationsSkeleton />
        </div>
      ) : (
        <>
          {refreshFailed && <RefreshFailure requestId={failureReference(refreshFailed.error)} onRetry={() => void refreshFailed.refetch()} />}
          {attention.map((row) => (
            <AttentionBanner key={row.id} workspaceId={workspaceId} connection={row} />
          ))}
          {connect.error && (
            <ErrorState message={failureMessage(connect.error)} requestId={failureReference(connect.error)} />
          )}
          <Providers
            providers={providers.data}
            onNewWebhook={canManage ? () => setCreating(true) : undefined}
            onConnect={
              canManage
                ? (code) => {
                    setConnecting(code);
                    connect.mutate(() => integrationsApi.startOAuth(workspaceId, code));
                  }
                : undefined
            }
            connecting={connect.isPending ? connecting : null}
          />
          {membership.data?.modules.includes("lead_capture") && <FormsSection canManage={canManage} />}
          <section aria-labelledby="connections-title" className="grid min-w-0 gap-3">
            <div className="grid gap-0.5">
              <h2 id="connections-title" className="m-0 text-base font-semibold text-ink">
                Connections
              </h2>
              <p className="m-0 text-sm text-ink-muted">{summary(rows.length, attention.length, connections.hasNextPage)}</p>
            </div>
            {rows.length === 0 ? (
              <Empty onNewWebhook={canManage ? () => setCreating(true) : undefined} />
            ) : (
              <ConnectionTable workspaceId={workspaceId} rows={rows} zone={zone} />
            )}
            {connections.hasNextPage && (
              <div>
                <Button size="sm" pending={connections.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void connections.fetchNextPage()}>
                  Show more connections
                </Button>
              </div>
            )}
          </section>
        </>
      )}
      <CreateWebhookDialog open={creating} onOpenChange={setCreating} onDone={setToast} />
      <Toast message={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

function summary(count: number, attention: number, more: boolean) {
  if (count === 0) return "Nothing is connected yet.";
  const total = `${count}${more ? "+" : ""} ${count === 1 && !more ? "connection" : "connections"}`;
  return attention ? `${total}, ${attention} ${attention === 1 ? "needs" : "need"} attention.` : `${total}.`;
}

function AttentionBanner({ workspaceId, connection }: { workspaceId: string; connection: Connection }) {
  const reauth = connection.status === "NEEDS_REAUTH";
  return (
    <div role="status" className="flex flex-wrap items-start gap-3 rounded-surface border border-warning/30 bg-warning-tint px-4 py-3 text-sm">
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="font-medium text-ink">
          {connection.displayName} {reauth ? "needs reauthorization" : "is failing"}
        </span>
        <span className="text-ink-muted">{reasonText(connection.statusReason ?? connection.lastErrorCode) ?? "New leads may not be arriving."}</span>
      </div>
      <Button size="sm" asChild>
        <Link href={`/w/${workspaceId}/settings/integrations/${connection.id}`}>Open connection</Link>
      </Button>
    </div>
  );
}

function Providers({
  providers,
  onNewWebhook,
  onConnect,
  connecting,
}: {
  providers: readonly Provider[];
  onNewWebhook: (() => void) | undefined;
  onConnect: ((code: string) => void) | undefined;
  /** The provider whose consent page is being opened. */
  connecting: string | null;
}) {
  const [search, setSearch] = useState("");
  const shown = useMemo(() => {
    const text = search.trim().toLowerCase();
    return text ? providers.filter((provider) => provider.name.toLowerCase().includes(text)) : providers;
  }, [providers, search]);
  return (
    <section aria-labelledby="providers-title" className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h2 id="providers-title" className="m-0 text-base font-semibold text-ink">
            Providers
          </h2>
          <p className="m-0 text-sm text-ink-muted">Only providers set up on this server are listed.</p>
        </div>
        {providers.length > 5 && <SearchInput id="provider-search" label="Search providers" placeholder="Search providers" value={search} onValueChange={setSearch} className="w-full md:w-64" />}
      </div>
      <Table label="Providers" headings={onNewWebhook ? ["Provider", "Type", "Status", "Actions"] : ["Provider", "Type", "Status"]} hideOnSmall={[1]} hiddenHeadings={[3]}>
        {shown.map((provider) => (
          <tr key={provider.code} className={rowClass}>
            <td className={cellClass}>
              <Named mark={monogram(provider.name)} title={provider.name} detail={providerHint[provider.code] ?? categoryLabel[provider.category] ?? ""} />
            </td>
            <td className={`${cellClass} text-ink-muted max-md:hidden`}>{categoryLabel[provider.category] ?? provider.category}</td>
            <td className={cellClass}>
              {provider.attentionCount > 0 ? (
                <Badge tone="warning">
                  <CircleAlert aria-hidden="true" />
                  {provider.attentionCount === 1 ? "1 needs attention" : `${provider.attentionCount} need attention`}
                </Badge>
              ) : provider.connectionCount > 0 ? (
                <Badge tone="success">{provider.connectionCount === 1 ? "1 connection" : `${provider.connectionCount} connections`}</Badge>
              ) : (
                <Badge tone="outline">Not connected</Badge>
              )}
            </td>
            {onNewWebhook && (
              <td className={`${cellClass} text-right max-md:col-span-2 max-md:text-left`}>
                {provider.code === "custom-webhook" && (
                  <Button size="sm" onClick={onNewWebhook}>
                    <Plus aria-hidden="true" />
                    New webhook
                  </Button>
                )}
                {provider.authKind === "OAUTH2" && provider.category !== "CALENDAR" && onConnect && (
                  <Button
                    size="sm"
                    aria-label={`Connect ${provider.name}`}
                    pending={connecting === provider.code}
                    pendingLabel="Opening…"
                    disabled={connecting !== null && connecting !== provider.code}
                    onClick={() => onConnect(provider.code)}
                  >
                    <Link2 aria-hidden="true" />
                    Connect
                  </Button>
                )}
              </td>
            )}
          </tr>
        ))}
      </Table>
      {shown.length === 0 && <p className="m-0 text-sm text-ink-muted">No provider matches.</p>}
    </section>
  );
}

function ConnectionTable({ workspaceId, rows, zone }: { workspaceId: string; rows: readonly Connection[]; zone: string }) {
  return (
    <Table label="Connections" headings={["Connection", "Status", "Activity", "Connected by"]} hideOnSmall={[2, 3]}>
      {rows.map((row) => {
        const status = statusLabel[row.status];
        return (
          <tr key={row.id} className={rowClass}>
            <td className={cellClass}>
              <Named
                mark={monogram(row.providerName)}
                title={
                  <Link href={`/w/${workspaceId}/settings/integrations/${row.id}`} className="font-medium [overflow-wrap:anywhere]">
                    {row.displayName}
                  </Link>
                }
                detail={row.externalAccountName ? `${row.providerName} · ${row.externalAccountName}` : row.providerName}
              />
            </td>
            <td className={cellClass}>
              <span className="flex flex-wrap gap-1.5">
                <Badge tone={status.tone}>{status.label}</Badge>
                {/* A member's own mailbox: listed here so that Owners and Admins can disconnect it. */}
                {row.scope === "PERSONAL" && <Badge tone="outline">Personal</Badge>}
              </span>
            </td>
            <td className={`${cellClass} text-ink-muted tabular-nums max-md:hidden`}>{activity(row, zone)}</td>
            <td className={`${cellClass} text-ink-muted max-md:hidden`}>{row.createdBy.name}</td>
          </tr>
        );
      })}
    </Table>
  );
}

/** The latest thing that happened to a connection. */
export function activity(row: Connection, zone: string) {
  if (row.status === "REVOKED") return "Disconnected";
  const success = row.lastSuccessAt ? Date.parse(row.lastSuccessAt) : 0;
  const error = row.lastErrorAt ? Date.parse(row.lastErrorAt) : 0;
  if (!success && !error) return "Nothing received yet";
  return error > success && row.lastErrorAt
    ? `Last error ${formatInZone(row.lastErrorAt, zone)}`
    : `Last success ${formatInZone(row.lastSuccessAt ?? "", zone)}`;
}

const rowClass =
  "border-t border-border-subtle align-middle first:border-t-0 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-center max-md:gap-x-3 max-md:px-4 max-md:py-3";
const cellClass = "px-4 py-3 max-md:p-0";

function Table({
  label,
  headings,
  hideOnSmall,
  hiddenHeadings = [],
  children,
}: {
  label: string;
  headings: readonly string[];
  hideOnSmall: readonly number[];
  /** Headings read by screen readers only, such as the actions column. */
  hiddenHeadings?: readonly number[];
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface">
      <table aria-label={label} className="w-full border-collapse text-left text-sm max-md:block">
        <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-md:sr-only">
          <tr>
            {headings.map((heading, place) => (
              <th key={heading} scope="col" className={`px-4 py-2.5 font-medium ${hideOnSmall.includes(place) ? "max-md:hidden" : ""}`}>
                {hiddenHeadings.includes(place) ? <span className="sr-only">{heading}</span> : heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="max-md:block">{children}</tbody>
      </table>
    </div>
  );
}

function Named({ mark, title, detail }: { mark: string; title: ReactNode; detail: string }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-control bg-surface-muted text-xs font-semibold text-ink-muted">
        {mark}
      </span>
      <span className="grid min-w-0">
        <span className="font-medium text-ink [overflow-wrap:anywhere]">{title}</span>
        <span className="text-xs text-ink-muted [overflow-wrap:anywhere]">{detail}</span>
      </span>
    </span>
  );
}

function Empty({ onNewWebhook }: { onNewWebhook: (() => void) | undefined }) {
  return (
    <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
      <Globe className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
      <h3 className="m-0 text-base font-semibold text-ink">No connections yet</h3>
      <p className="m-0 max-w-md text-sm text-ink-muted">Connect an ad platform, or create a webhook for your website's enquiry form.</p>
      {onNewWebhook && (
        <Button variant="primary" className="mt-2" onClick={onNewWebhook}>
          <Plus aria-hidden="true" />
          New webhook
        </Button>
      )}
    </div>
  );
}
