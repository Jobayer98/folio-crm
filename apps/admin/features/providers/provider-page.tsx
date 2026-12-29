"use client";
import { useMutation } from "@tanstack/react-query";
import { Copy, KeyRound, Plug, PlugZap, Power, PowerOff, ScrollText, Settings2, Webhook } from "lucide-react";
import { useParams } from "next/navigation";
import { type ReactNode, useMemo, useState } from "react";
import { ConnectionBadge, connectionStates, scopeName } from "../../components/connection-status";
import { DeliveryBadge } from "../../components/delivery-status";
import { useToast } from "../../components/overlays";
import { DataTable, type TableConfig, specOf } from "../../components/table/data-table";
import { Badge, Button, Callout, ErrorState, KeyValues, LinkTabs, Metrics, NotFoundState, PageHeader, Panel, RefreshFailure, State, Titled, type Tone } from "../../components/ui";
import { type Schema, api, isMissing } from "../../lib/api";
import { date, dateTime, milliseconds, relative, sentence } from "../../lib/format";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { type ProviderDetail, ProviderBadge, categoryNames, useProvider, useRefresh } from "./data";
import { CredentialsDialog, SwitchDialog } from "./dialogs";
import { type ProviderTab, hrefOf, providerTabs } from "./tabs";

const none = <span className="muted">—</span>;

/** One provider: Folio's credentials there, its webhook, who is connected and what went wrong. Secrets are never shown. */
export function ProviderPage({ tab }: { tab: ProviderTab }) {
  const { provider: code } = useParams<{ provider: string }>();
  const { can } = useSession();
  const query = useProvider(code, can("integrations.view"));
  const provider = query.data;
  const title = provider ? (tab === "configuration" ? provider.name : `${providerTabs[tab]} · ${provider.name}`) : "Provider";
  return (
    <Page title={title} permission="integrations.view" parent={{ label: "Integration Providers", href: "/providers" }}>
      {provider ? (
        <>
          {query.isError && <RefreshFailure what="This provider" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
          <Frame provider={provider} tab={tab} />
        </>
      ) : query.isError ? (
        <div className="panel">
          {isMissing(query.error) ? <NotFoundState what="Provider" back="/providers" backLabel="Back to providers" /> : <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

function Frame({ provider, tab }: { provider: ProviderDetail; tab: ProviderTab }) {
  const { can } = useSession();
  const manage = can("integrations.manage");
  const [dialog, setDialog] = useState<"configure" | "secret" | "switch">();
  const { code, name, category, status, enabled, switchable, editable, source, testMessage } = provider;
  const close = () => setDialog(undefined);
  const shown = (Object.keys(providerTabs) as ProviderTab[]).filter((each) => (each !== "webhooks" || provider.webhook) && (each !== "connections" || provider.connections));
  const content: Record<ProviderTab, ReactNode> = {
    configuration: <Configuration provider={provider} manage={manage} onConfigure={() => setDialog("configure")} onReplace={() => setDialog("secret")} />,
    webhooks: <Webhooks provider={provider} />,
    connections: <Connections provider={provider} />,
    logs: <Logs provider={provider} />,
  };
  return (
    <>
      <PageHeader
        title={name}
        badges={<ProviderBadge status={status} />}
        meta={
          <>
            <span>{categoryNames[category]}</span>
            <span className="mono">{code}</span>
          </>
        }
        actions={
          manage && (
            <>
              {provider.testable && <TestButton provider={provider} />}
              {switchable && (
                <Button icon={enabled ? PowerOff : Power} variant={enabled ? "danger-soft" : "primary"} onClick={() => setDialog("switch")}>
                  {enabled ? "Switch off" : "Switch on"}
                </Button>
              )}
            </>
          )
        }
      />
      {!enabled && (
        <Callout tone="warning" icon={PowerOff}>
          <strong>Switched off for everyone.</strong> Reading, sending and webhooks have stopped. Connections are kept and go on once it is on again.
        </Callout>
      )}
      {testMessage && (
        <Callout tone="danger">
          <strong>The last test failed.</strong> {testMessage}
        </Callout>
      )}
      {source === null && editable === "APP" && (
        <Callout
          tone="info"
          action={
            manage && (
              <Button small icon={Settings2} onClick={() => setDialog("configure")}>
                Configure
              </Button>
            )
          }
        >
          {name} has no credentials yet, so it is not offered to businesses.
        </Callout>
      )}
      <LinkTabs label={`Parts of ${name}`} tabs={shown.map((each) => ({ href: hrefOf(code, each), label: providerTabs[each] }))} current={hrefOf(code, tab)} />
      {shown.includes(tab) ? (
        content[tab]
      ) : (
        <div className="panel">
          <State icon={Plug} title="Not used by this provider">
            {name} has no {providerTabs[tab].toLowerCase()}.
          </State>
        </div>
      )}
      {dialog === "switch" ? <SwitchDialog provider={provider} close={close} /> : dialog && <CredentialsDialog provider={provider} whole={dialog === "configure"} close={close} />}
    </>
  );
}

function TestButton({ provider: { code, name } }: { provider: ProviderDetail }) {
  const refresh = useRefresh();
  const toast = useToast();
  const test = useMutation({
    mutationFn: () => api<Schema["OperatorProviderTestResponse"]>("POST", `providers/${code}/test`),
    onSuccess: ({ data }) => {
      toast(data.ok ? `${name} accepted the credentials` : "The test failed", { detail: data.message ?? `Answered in ${milliseconds(data.durationMs)}.`, tone: data.ok ? "success" : "danger" });
    },
    onSettled: () => refresh(),
    onError: () => toast("The test could not be done", { detail: "Try again in a moment.", tone: "danger" }),
  });
  return (
    <Button icon={PlugZap} pending={test.isPending} pendingLabel="Testing…" onClick={() => test.mutate()}>
      Test
    </Button>
  );
}

/** What is known of a secret: that it is there, and at most how it ends. */
const Masked = ({ lastFour }: { lastFour: string | null }) => (
  <span className="mono">
    <span aria-hidden="true">••••••••{lastFour}</span>
    <span className="sr-only">{lastFour ? `Set, ends in ${lastFour}` : "Set, too short to show a part of"}</span>
  </span>
);

function CopyValue({ value, label }: { value: string; label: string }) {
  const toast = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast(`${label} copied`);
    } catch {
      toast("Your browser did not allow copying", { detail: "Select the text and copy it.", tone: "danger" });
    }
  };
  return (
    <span className="row-wrap">
      <span className="mono wrap-anywhere">{value}</span>
      <Button small variant="ghost" icon={Copy} aria-label={`Copy the ${label.toLowerCase()}`} onClick={copy}>
        Copy
      </Button>
    </span>
  );
}

function Configuration({ provider, manage, onConfigure, onReplace }: { provider: ProviderDetail; manage: boolean; onConfigure: () => void; onReplace: () => void }) {
  const { editable, source, secret, clientId, testedAt, testCode, scopes, callbackUrl, category } = provider;
  if (category === "EMAIL") {
    return (
      <Panel title="Email delivery" description="The service that sends Folio’s own emails">
        <KeyValues
          pairs={[
            ["Settings", "On the server. The mail login is known only to the background workers that send."],
            ["Last working", provider.lastSuccessAt ? dateTime(provider.lastSuccessAt) : null],
          ]}
        />
      </Panel>
    );
  }
  return (
    <div className="grid cols-main align-start">
      <Panel
        title="Credentials"
        description="Folio’s own registration at this provider"
        actions={
          manage && (
            <>
              {editable !== "NONE" && source && (
                <Button small icon={KeyRound} onClick={onReplace}>
                  Replace secret
                </Button>
              )}
              {editable === "APP" && (
                <Button small icon={Settings2} onClick={onConfigure}>
                  Configure
                </Button>
              )}
            </>
          )
        }
      >
        <KeyValues
          pairs={[
            ...(editable === "APP" ? ([["Client ID", clientId && <CopyValue key="id" value={clientId} label="Client ID" />]] as const) : []),
            [category === "PAYMENTS" ? "API key" : "Client secret", secret && <Masked key="secret" lastFour={secret.lastFour} />],
            ["Set", source === "CONSOLE" ? `Here${secret?.replacedAt ? `, ${dateTime(secret.replacedAt)}` : ""}` : source === "SERVER" ? "On the server" : null],
            ["Last test", testedAt ? <span key="test" title={dateTime(testedAt)}>{testCode ? "Failed" : "Passed"} {relative(testedAt)}</span> : "Never tested here"],
            ...(callbackUrl ? ([["Callback address", <CopyValue key="callback" value={callbackUrl} label="Callback address" />]] as const) : []),
          ]}
        />
      </Panel>
      <Panel title="Scopes" description="What people allow when they connect">
        {scopes.length ? (
          <ul className="stack-sm">
            {scopes.map((scope) => (
              <li key={scope} className="mono small wrap-anywhere">
                {scope}
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">None: customers do not connect accounts of their own to it.</p>
        )}
      </Panel>
    </div>
  );
}

type Delivery = Schema["OperatorDeliverySummary"];
const deliveryBase = {
  label: "Latest deliveries", path: "", defaultSort: "", defaultSize: 25, rowKey: ({ id }: Delivery) => id, rowName: ({ id }: Delivery) => `Delivery ${id}`,
  empty: { icon: Webhook, title: "No deliveries", text: "What this provider sent in the last 30 days appears here." },
  columns: [
    { key: "id", label: "Delivery", render: ({ id }) => <span className="mono">{id}</span> },
    { key: "business", label: "Business", render: ({ business }) => (business ? (business.name ?? business.id) : none) },
    { key: "status", label: "Status", render: ({ status }) => <DeliveryBadge status={status} /> },
    { key: "error", label: "Error", render: ({ errorCode }) => (errorCode ? <span className="mono">{errorCode}</span> : none) },
    { key: "received", label: "Received", render: ({ receivedAt }) => <span className="nowrap">{relative(receivedAt)}</span> },
  ],
} satisfies TableConfig<Delivery>;
const deliverySpec = specOf<Delivery>(deliveryBase, []);

function Webhooks({ provider }: { provider: ProviderDetail }) {
  const { can } = useSession();
  const { code, webhook, webhooks } = provider;
  const linked = can("operations.view");
  const config = useMemo(() => ({ ...deliveryBase, path: `providers/${code}/deliveries`, ...(linked && { rowHref: ({ id }: Delivery) => `/webhooks/${id}` }) }), [code, linked]);
  if (!webhook) return null;
  return (
    <>
      <Metrics
        label="Webhooks in the last seven days"
        items={[
          { label: "Received", value: webhooks?.received ?? null, hint: "Last 7 days" },
          { label: "Failed", value: webhooks?.failed ?? null, hint: "Out of attempts" },
          { label: "Latest", value: webhooks?.lastReceivedAt ? relative(webhooks.lastReceivedAt) : null, hint: "Received" },
        ]}
      />
      <Panel title="Webhook address" description="Set this at the provider">
        <KeyValues
          pairs={[
            ["Address", <CopyValue key="url" value={webhook.url} label="Webhook address" />],
            ["Verification", webhook.signingSecret ? <Masked key="signing" lastFour={webhook.signingSecret.lastFour} /> : "No secret on the server yet: deliveries are refused"],
            ["Events", webhook.events.length ? <span key="events" className="small">{webhook.events.join(", ")}</span> : null],
          ]}
        />
      </Panel>
      <DataTable config={config} spec={deliverySpec} filters={[]} />
    </>
  );
}

type Connection = Schema["OperatorProviderConnection"];
const connectionBase = {
  label: "Customer connections", path: "", defaultSort: "", defaultSize: 25, search: "Search business", rowKey: ({ id }: Connection) => id, rowName: ({ business }: Connection) => business.name,
  empty: { icon: Plug, title: "No connections", text: "Businesses that connect this provider appear here." },
  columns: [
    { key: "business", label: "Business", render: ({ business, scope }) => <Titled plain title={business.name} detail={scopeName(scope)} /> },
    { key: "status", label: "State", render: ({ status }) => <ConnectionBadge status={status} /> },
    { key: "connected", label: "Connected", render: ({ connectedAt }) => <span className="nowrap">{date(connectedAt)}</span> },
    { key: "success", label: "Last sync", render: ({ lastSuccessAt }) => (lastSuccessAt ? <span className="nowrap">{relative(lastSuccessAt)}</span> : "Never") },
    { key: "error", label: "Last error", render: ({ lastErrorAt, lastErrorCode }) => (lastErrorAt ? <span title={dateTime(lastErrorAt)}><span className="mono">{lastErrorCode ?? "Unknown"}</span> · {relative(lastErrorAt)}</span> : none) },
  ],
} satisfies TableConfig<Connection>;
const connectionSpec = specOf<Connection>(connectionBase, ["status"]);
const connectionFilters = [{ name: "status", label: "State", options: Object.entries(connectionStates).map(([value, { label }]) => ({ value, label })) }];

function Connections({ provider: { code, connections, connectedBusinesses } }: { provider: ProviderDetail }) {
  const { can } = useSession();
  const linked = can("businesses.view");
  const config = useMemo(() => ({ ...connectionBase, path: `providers/${code}/connections`, ...(linked && { rowHref: ({ business }: Connection) => `/businesses/${business.id}/integrations` }) }), [code, linked]);
  if (!connections) return null;
  return (
    <>
      <Metrics
        label="Connections by state"
        items={[
          { label: "Businesses", value: connectedBusinesses, hint: "With a connection" },
          { label: "Active", value: connections.active, hint: "Working" },
          { label: "Failing", value: connections.failing, hint: "Or paused" },
          { label: "Need sign-in", value: connections.needsReauth, hint: "Waiting for the customer" },
        ]}
      />
      <DataTable config={config} spec={connectionSpec} filters={connectionFilters} />
    </>
  );
}

type Entry = Schema["OperatorProviderLogEntry"];
const events: Record<string, string> = {
  "provider.test": "Test of the credentials", "provider.configure": "Change of the credentials", "provider.rotate-secret": "Replacement of the secret",
  "provider.enable": "Switched on", "provider.disable": "Switched off", "connection.fail": "Customer connection",
};
const results: Record<Entry["result"], { label: string; tone: Tone }> = { SUCCESS: { label: "Success", tone: "success" }, FAILURE: { label: "Failed", tone: "danger" }, DENIED: { label: "Denied", tone: "warning" } };
const logBase = {
  label: "Operational logs", path: "", defaultSort: "", defaultSize: 25, rowKey: ({ id }: Entry) => id, rowName: ({ event }: Entry) => events[event] ?? sentence(event),
  empty: { icon: ScrollText, title: "Nothing yet", text: "Tests, changes and failed connections appear here." },
  columns: [
    { key: "event", label: "Event", render: ({ event, operatorName, businessName }) => <Titled plain title={events[event] ?? sentence(event)} detail={operatorName ?? businessName ?? ""} /> },
    { key: "result", label: "Result", render: ({ result }) => <Badge tone={results[result].tone}>{results[result].label}</Badge> },
    { key: "error", label: "Error", render: ({ errorCode }) => (errorCode ? <span className="mono">{errorCode}</span> : none) },
    { key: "reason", label: "Reason", render: ({ reason }) => reason ?? none },
    { key: "time", label: "Time", render: ({ occurredAt }) => <span className="nowrap">{dateTime(occurredAt)}</span> },
  ],
} satisfies TableConfig<Entry>;
const logSpec = specOf<Entry>(logBase, []);

function Logs({ provider: { code } }: { provider: ProviderDetail }) {
  const config = useMemo(() => ({ ...logBase, path: `providers/${code}/logs` }), [code]);
  return <DataTable config={config} spec={logSpec} filters={[]} />;
}
