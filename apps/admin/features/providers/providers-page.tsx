"use client";
import Link from "next/link";
import { ErrorState, Loading, Metrics, PageHeader, RefreshFailure, Skeleton, Titled } from "../../components/ui";
import { number, plural, relative } from "../../lib/format";
import { Page } from "../shell/public";
import { type Provider, ProviderBadge, categoryNames, useProviders } from "./data";

/** The outside services Folio works with, and how each is doing. */
export function ProvidersPage() {
  return (
    <Page title="Integration Providers" permission="integrations.view">
      <Providers />
    </Page>
  );
}

function Providers() {
  const query = useProviders();
  const providers = query.data;
  const count = (...wanted: Provider["status"][]) => providers?.filter(({ status }) => wanted.includes(status)).length;
  return (
    <>
      <PageHeader title="Integration Providers" description="The outside services Folio works with: their credentials, webhooks and connected businesses." />
      {query.isError && !providers ? (
        <div className="panel">
          <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
        </div>
      ) : (
        <>
          {query.isError && <RefreshFailure what="The providers" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
          <Metrics
            label="Providers by status"
            items={[
              { label: "Ready", value: count("READY"), hint: "Set up and working" },
              { label: "Failing", value: count("FAILING"), hint: "The last test failed" },
              { label: "Switched off", value: count("DISABLED"), hint: "Paused for everyone" },
              { label: "Not set up", value: count("NOT_SET_UP"), hint: "No credentials yet" },
            ]}
          />
          {providers ? <Table providers={providers} /> : <TableLoading />}
        </>
      )}
    </>
  );
}

const TableLoading = () => (
  <div className="panel">
    <div className="panel-body">
      <Loading label="Loading providers">
        <div className="stack">
          {["a", "b", "c", "d"].map((line) => (
            <Skeleton key={line} height={28} />
          ))}
        </div>
      </Loading>
    </div>
  </div>
);

const none = <span className="muted">—</span>;
const Table = ({ providers }: { providers: readonly Provider[] }) => (
  <section className="panel" aria-label="Providers">
    <div className="panel-body flush">
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a table that scrolls sideways must be reachable by keyboard. */}
      <section className="table-wrap" aria-label="Table of providers" tabIndex={0}>
        <table className="table stack-table">
          <thead>
            <tr>
              <th scope="col">Provider</th>
              <th scope="col">Status</th>
              <th scope="col">Connections</th>
              <th scope="col">Webhooks, 7 days</th>
              <th scope="col" className="col-num">
                Businesses
              </th>
              <th scope="col">Last success</th>
            </tr>
          </thead>
          <tbody>
            {providers.map((provider) => (
              <tr key={provider.code}>
                <td className="cell-primary cell-text">
                  <Link href={`/providers/${provider.code}`}>
                    <Titled plain title={provider.name} detail={categoryNames[provider.category]} />
                  </Link>
                </td>
                <td data-label="Status">
                  <ProviderBadge status={provider.status} />
                </td>
                <td data-label="Connections">{connectionsText(provider) ?? none}</td>
                <td data-label="Webhooks, 7 days">{webhooksText(provider) ?? none}</td>
                <td data-label="Businesses" className="col-num">
                  {provider.connectedBusinesses === null ? none : number(provider.connectedBusinesses)}
                </td>
                <td data-label="Last success">{provider.lastSuccessAt ? <span className="nowrap">{relative(provider.lastSuccessAt)}</span> : none}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  </section>
);

export function connectionsText({ connections }: Provider): string | null {
  if (!connections) return null;
  const { active, failing, needsReauth } = connections;
  const parts = [active > 0 && `${number(active)} active`, failing > 0 && `${number(failing)} failing`, needsReauth > 0 && `${plural(needsReauth, "needs", "need")} sign-in`].filter(Boolean);
  return parts.length ? parts.join(", ") : "None yet";
}
export function webhooksText({ webhooks }: Provider): string | null {
  if (!webhooks) return null;
  if (webhooks.received === 0) return "None received";
  return `${number(webhooks.received)} received${webhooks.failed ? `, ${number(webhooks.failed)} failed` : ""}`;
}
