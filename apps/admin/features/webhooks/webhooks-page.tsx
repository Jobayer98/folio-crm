"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Ban, CircleCheck, CircleX, Clock, RotateCw, Webhook } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";
import { FieldOutline } from "../../components/field-outline";
import { ConfirmDialog, Drawer, type MenuEntry, useToast } from "../../components/overlays";
import { DataTable, type Filter, type TableConfig, specOf } from "../../components/table/data-table";
import { Badge, Button, Callout, ErrorState, KeyValues, Loading, Metrics, NotFoundState, PageHeader, RefreshFailure, Skeleton, Titled } from "../../components/ui";
import { ApiFailure, type Schema, api, failureText } from "../../lib/api";
import { bytes, dateTime, milliseconds, percent, relative, sentence } from "../../lib/format";
import { Page, useSession } from "../shell/public";

type Delivery = Schema["OperatorDeliverySummary"];
const statuses = {
  RECEIVED: { label: "Waiting", tone: "info", icon: Clock },
  PROCESSED: { label: "Processed", tone: "success", icon: CircleCheck },
  REJECTED: { label: "Rejected", tone: "warning", icon: Ban },
  FAILED: { label: "Failed", tone: "danger", icon: CircleX },
} as const;
const sources: Record<string, string> = { "hook.custom-webhook": "Custom webhook", "hook.billing": "Billing provider", "form.submission": "Web form", "communication.mail": "Mailbox email" };
const sourceName = (source: string) => sources[source] ?? sentence(source.replace(/^hook\./, "").replaceAll(".", " "));
const Status = ({ status }: { status: Delivery["status"] }) => (
  <Badge tone={statuses[status].tone} icon={statuses[status].icon}>
    {statuses[status].label}
  </Badge>
);
const none = <span className="muted">—</span>;

const config: TableConfig<Delivery> = {
  label: "Webhook deliveries",
  path: "webhook-deliveries",
  exportName: "webhooks",
  defaultSort: "-received",
  defaultSize: 25,
  search: "Search source, ID or business",
  dateLabel: "Received",
  rowKey: ({ id }) => id,
  rowName: ({ source, id }) => `${sourceName(source)} ${id}`,
  empty: { icon: Webhook, title: "No deliveries", text: "What other systems and web forms send to businesses appears here." },
  columns: [
    { key: "source", label: "Delivery", render: ({ source, id }) => <Titled title={sourceName(source)} detail={id} /> },
    { key: "business", label: "Business", render: ({ business }) => (business ? <span className="truncate">{business.name ?? business.id}</span> : none) },
    { key: "status", label: "Status", render: ({ status }) => <Status status={status} /> },
    { key: "error", label: "Error", render: ({ errorCode }) => (errorCode ? <span className="mono truncate">{errorCode}</span> : none) },
    { key: "attempts", label: "Attempts", numeric: true, render: ({ attempts }) => attempts },
    { key: "duration", label: "Duration", numeric: true, render: ({ durationMs }) => (durationMs === null ? none : <span className="nowrap">{milliseconds(durationMs)}</span>) },
    { key: "replayOf", label: "Replay of", hidden: true, render: ({ replayOf }) => (replayOf ? <span className="mono">{replayOf}</span> : none) },
    { key: "received", label: "Received", sort: "received", render: ({ receivedAt }) => <span className="nowrap">{relative(receivedAt)}</span> },
  ],
};
const spec = specOf(config, ["source", "status"]);

/** What other systems sent to businesses and what became of it. Contents are not shown (BR-OPS-035). */
export function WebhooksPage() {
  return (
    <Page title="Webhook Logs" permission="operations.view">
      <WebhookLog />
    </Page>
  );
}

function WebhookLog() {
  const { deliveryId } = useParams<{ deliveryId?: string }>();
  const search = useSearchParams().toString();
  const router = useRouter();
  const kept = search ? `?${search}` : "";
  const { can } = useSession();
  const [replaying, setReplaying] = useState<Delivery>();
  const [asking, setAsking] = useState(false);
  const replay = (delivery: Delivery) => {
    setReplaying(delivery);
    setAsking(true);
  };
  const query = useQuery({ queryKey: ["webhooks-summary"], queryFn: ({ signal }) => api<Schema["OperatorDeliveryCountsResponse"]>("GET", "webhook-deliveries-summary", { signal }) });
  const summary = query.data?.data;
  const counts = summary?.statuses;
  const finished = counts && counts.PROCESSED + counts.REJECTED + counts.FAILED;
  const filters: Filter[] = [
    { name: "source", label: "Source", options: (summary?.sources ?? []).map((source) => ({ value: source, label: sourceName(source) })) },
    { name: "status", label: "Status", options: Object.entries(statuses).map(([value, { label }]) => ({ value, label })) },
  ];
  const menu = (delivery: Delivery): MenuEntry[] => [
    { label: "View delivery", icon: ArrowRight, href: `/webhooks/${delivery.id}${kept}` },
    ...(can("operations.manage") && replayable(delivery) ? [{ label: "Replay", icon: RotateCw, onSelect: () => replay(delivery) }] : []),
  ];
  return (
    <>
      <PageHeader title="Webhook Logs" description="What other systems and web forms sent to businesses in the last 30 days, and what became of it." />
      {query.isError && counts && <RefreshFailure what="The figures" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
      {query.isError && !counts ? (
        <Callout tone="danger" action={<Button small onClick={() => query.refetch()} pending={query.isFetching}>Try again</Button>}>
          The figures did not load. {failureText(query.error)}
        </Callout>
      ) : (
        <Metrics
          label="Deliveries by status"
          items={[
            { label: "Deliveries", value: counts && counts.RECEIVED + counts.PROCESSED + counts.REJECTED + counts.FAILED, hint: "Last 30 days" },
            { label: "Processed", value: counts && (finished ? percent((counts.PROCESSED / finished) * 100) : null), hint: "Of the finished ones", href: "/webhooks?status=PROCESSED" },
            { label: "Waiting", value: counts?.RECEIVED, hint: "Not processed yet", href: "/webhooks?status=RECEIVED" },
            { label: "Rejected", value: counts?.REJECTED, hint: "Not accepted by their rules", href: "/webhooks?status=REJECTED" },
            { label: "Failed", value: counts?.FAILED, hint: "Out of attempts", href: "/webhooks?status=FAILED" },
          ]}
        />
      )}
      <DataTable config={{ ...config, rowHref: ({ id }) => `/webhooks/${id}${kept}`, rowActions: menu }} spec={spec} filters={filters} />
      <Drawer open={deliveryId !== undefined} onOpenChange={() => router.push(`/webhooks${kept}`)} title="Webhook delivery">
        {deliveryId && <DeliveryDetails id={deliveryId} kept={kept} onReplay={replay} />}
      </Drawer>
      {replaying && <ReplayDialog delivery={replaying} open={asking} onOpenChange={setAsking} onDone={(id) => router.push(`/webhooks/${id}${kept}`)} />}
    </>
  );
}
/** Whether it makes sense to ask; whether its content is still there only the server knows. */
const replayable = ({ status, business }: Delivery) => status !== "RECEIVED" && business !== null;

function useRefreshDeliveries() {
  const client = useQueryClient();
  return useCallback(() => Promise.all([["table", "webhook-deliveries"], ["webhook"], ["webhooks-summary"], ["health"]].map((queryKey) => client.invalidateQueries({ queryKey }))), [client]);
}

function ReplayDialog({ delivery, open, onOpenChange, onDone }: { delivery: Delivery; open: boolean; onOpenChange: (open: boolean) => void; onDone: (id: string) => void }) {
  const toast = useToast();
  const refresh = useRefreshDeliveries();
  async function confirm() {
    try {
      const { data } = await api<Schema["OperatorDeliveryResponse"]>("POST", `webhook-deliveries/${delivery.id}/replay`);
      toast("Delivery replayed", { detail: "It is processed as a new delivery." });
      void refresh();
      onDone(data.id);
    } catch (error) {
      if (error instanceof ApiFailure && error.status === 409) void refresh();
      throw error;
    }
  }
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Replay this delivery?"
      confirmLabel="Replay"
      impact={[`What was received is processed again for ${delivery.business?.name ?? "the business"}.`, "What was already applied is not applied twice.", "A new delivery appears in this log and names this one."]}
      onConfirm={confirm}
    />
  );
}

function DeliveryDetails({ id, kept, onReplay }: { id: string; kept: string; onReplay: (delivery: Delivery) => void }) {
  const { can } = useSession();
  const query = useQuery({
    queryKey: ["webhook", id],
    queryFn: ({ signal }) => api<Schema["OperatorDeliveryResponse"]>("GET", `webhook-deliveries/${encodeURIComponent(id)}`, { signal }),
    refetchInterval: ({ state }) => (state.data?.data.status === "RECEIVED" ? 3_000 : false),
  });
  if (query.isError && !query.data) {
    const missing = query.error instanceof ApiFailure && (query.error.status === 404 || query.error.status === 400);
    return missing ? <NotFoundState what="Delivery" back={`/webhooks${kept}`} backLabel="Back to the log" /> : <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />;
  }
  if (!query.data) {
    return (
      <Loading>
        <Skeleton width="50%" height={18} />
        {[80, 65, 72, 58].map((width) => (
          <Skeleton key={width} width={`${width}%`} />
        ))}
      </Loading>
    );
  }
  const delivery = query.data.data;
  const { content } = delivery;
  const refusal = delivery.status === "RECEIVED" ? "It can be replayed once it is processed." : !delivery.business ? "It belongs to no business, so nothing can process it again." : !content ? "Its content was deleted, so it cannot be processed again." : undefined;
  return (
    <>
      {query.isError && <RefreshFailure what="This delivery" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
      <div className="stack-sm">
        <h3>{sourceName(delivery.source)}</h3>
        <div className="row-wrap">
          <Status status={delivery.status} />
          {delivery.replayOf && <Badge tone="plain" icon={RotateCw}>Replay</Badge>}
        </div>
      </div>
      <KeyValues
        pairs={[
          ["Delivery ID", <span key="id" className="mono wrap-anywhere">{delivery.id}</span>],
          ["Business", delivery.business ? (delivery.business.name ?? <span className="mono">{delivery.business.id}</span>) : null],
          ["Received", dateTime(delivery.receivedAt)],
          ["Finished", delivery.processedAt ? dateTime(delivery.processedAt) : null],
          ["Duration", delivery.durationMs === null ? null : milliseconds(delivery.durationMs)],
          ["Attempts", delivery.attempts],
          ["Error", delivery.errorCode ? <span key="error" className="mono">{delivery.errorCode}</span> : null],
          ...(delivery.replayOf ? ([["Replay of", <Link key="replay" className="mono wrap-anywhere" href={`/webhooks/${delivery.replayOf}${kept}`}>{delivery.replayOf}</Link>]] as const) : []),
        ]}
      />
      <section aria-label="Content" className="stack-sm">
        <div className="section-title">Content</div>
        <p className="small muted">{content ? `${bytes(content.bytes)}, kept until ${dateTime(delivery.contentExpiresAt ?? delivery.receivedAt)}. Only the names and sizes of its fields are shown.` : "Deleted. The entry itself stays for 30 days."}</p>
        {content && <div className="panel"><FieldOutline fields={content.fields} empty="It has no fields to list: it is an email, a form or plain text." /></div>}
      </section>
      {can("operations.manage") &&
        (refusal ? (
          <p className="small muted">{refusal}</p>
        ) : (
          <div>
            <Button variant="primary" icon={RotateCw} onClick={() => onReplay(delivery)}>
              Replay delivery
            </Button>
          </div>
        ))}
    </>
  );
}
