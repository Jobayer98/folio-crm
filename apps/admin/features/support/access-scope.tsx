import type { ReactNode } from "react";
import { scopeName, connectionStates } from "../../components/connection-status";
import { DeliveryBadge } from "../../components/delivery-status";
import { SubscriptionBadge } from "../../components/business-status";
import { Badge, Callout, KeyValues } from "../../components/ui";
import type { Schema } from "../../lib/api";
import { date, dateTime, money, number, plural, sentence } from "../../lib/format";
import type { AccessView } from "./access-data";

const none = <span className="muted">—</span>;
const at = (iso: string | null) => (iso ? <span className="nowrap">{dateTime(iso)}</span> : none);
const code = (value: string | null) => (value ? <span className="mono">{value}</span> : none);

/** A list that is only read here: no search, no pages. Its first column names the row. */
function Rows<Row>({ title, columns, rows, empty, note }: { title: string; columns: ReadonlyArray<readonly [string, (row: Row) => ReactNode]>; rows: readonly Row[]; empty: string; note?: string }) {
  return (
    <section className="stack-sm" aria-label={title}>
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <p className="small muted">{empty}</p>
      ) : (
        <div className="table-wrap">
          <table className="table stack-table">
            <thead>
              <tr>
                {columns.map(([name]) => (
                  <th key={name} scope="col">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the rows come without IDs and are replaced as a whole.
                <tr key={index}>
                  {columns.map(([name, render], column) => (
                    <td key={name} {...(column === 0 ? { className: "cell-primary" } : { "data-label": name })}>
                      {render(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {note && <p className="xsmall muted">{note}</p>}
    </section>
  );
}

const Configuration = ({ settings, pipelines, roles, members, moreMembers }: Schema["OperatorAccessConfiguration"]) => (
  <>
    <KeyValues
      pairs={[
        ["Name", settings.name],
        ["Currency", settings.currency],
        ["Time zone", settings.timezone],
        ["Phone region", settings.defaultPhoneRegion],
        ["Two-step sign-in", settings.requireMfa ? "Required for everybody" : "Up to each member"],
      ]}
    />
    <Rows
      title="Pipelines"
      rows={pipelines}
      empty="No pipelines."
      columns={[
        ["Pipeline", ({ name, archived }) => <span className="wrap-anywhere">{name} {archived && <Badge>Archived</Badge>}</span>],
        ["Stages", ({ stages }) => <span className="wrap-anywhere">{stages.map(({ name, probability, archived }) => `${name} (${archived ? "archived" : `${probability}%`})`).join(", ") || "None"}</span>],
      ]}
    />
    <Rows
      title="Roles"
      rows={roles}
      empty="No roles."
      columns={[
        ["Role", ({ name, description }) => <span className="wrap-anywhere">{name}{description && <span className="block xsmall muted">{description}</span>}</span>],
        ["Kind", ({ builtIn }) => (builtIn ? "Built in" : "Custom")],
        ["Members", ({ members }) => number(members)],
        ["Permissions", ({ permissions }) => (
          <details>
            <summary>{plural(permissions.length, "permission")}</summary>
            <span className="mono xsmall wrap-anywhere">{permissions.join(", ")}</span>
          </details>
        )],
      ]}
    />
    <Rows
      title="Members"
      rows={members}
      empty="No members."
      {...(moreMembers && { note: `Only the first ${members.length} are shown.` })}
      columns={[
        ["Member", ({ name, email }) => <span className="wrap-anywhere">{name}<span className="block xsmall muted">{email}</span></span>],
        ["Role", ({ role }) => sentence(role)],
        ["Status", ({ status }) => <Badge tone={status === "ACTIVE" ? "success" : "neutral"}>{sentence(status)}</Badge>],
        ["Joined", ({ joinedAt }) => date(joinedAt)],
      ]}
    />
  </>
);

const connectionBadge = (status: string) => {
  const known = connectionStates[status as keyof typeof connectionStates];
  return <Badge tone={known?.tone ?? "neutral"}>{known?.label ?? sentence(status)}</Badge>;
};
const runTones = { QUEUED: "neutral", RUNNING: "info", COMPLETED: "success", FAILED: "danger", CANCELLED: "neutral" } as const;
const Integrations = ({ connections, runs, deliveries }: Schema["OperatorAccessIntegrations"]) => (
  <>
    <Rows
      title="Connections"
      rows={connections}
      empty="This business has not connected anything."
      columns={[
        ["Provider", ({ provider, scope }) => <span>{sentence(provider)}<span className="block xsmall muted">{scopeName(scope)}</span></span>],
        ["Status", ({ status }) => connectionBadge(status)],
        ["Connected by", ({ connectedBy }) => connectedBy],
        ["Last worked", ({ lastSuccessAt }) => at(lastSuccessAt)],
        ["Last error", ({ lastErrorAt, lastErrorCode }) => (lastErrorAt ? <span>{code(lastErrorCode)} {at(lastErrorAt)}</span> : none)],
      ]}
    />
    <Rows
      title="Latest sync runs"
      rows={runs}
      empty="Nothing was synchronised yet."
      columns={[
        ["Provider", ({ provider, kind }) => `${sentence(provider)}, ${kind === "BACKFILL" ? "first import" : "comparison"}`],
        ["Status", ({ status }) => <Badge tone={runTones[status]}>{sentence(status)}</Badge>],
        ["Received", ({ received, duplicates, failed }) => `${number(received)} (${number(duplicates)} known, ${number(failed)} failed)`],
        ["Error", ({ errorCode }) => code(errorCode)],
        ["Started", ({ startedAt }) => at(startedAt)],
        ["Finished", ({ finishedAt }) => at(finishedAt)],
      ]}
    />
    <Rows
      title="Latest deliveries"
      rows={deliveries}
      empty="No other system sent anything."
      columns={[
        ["Source", ({ source }) => sentence(source)],
        ["Status", ({ status }) => <DeliveryBadge status={status} />],
        ["Error", ({ errorCode }) => code(errorCode)],
        ["Attempts", ({ attempts }) => number(attempts)],
        ["Received", ({ receivedAt }) => at(receivedAt)],
        ["Processed", ({ processedAt }) => at(processedAt)],
      ]}
    />
  </>
);

const jobTones = { pending: "neutral", running: "info", delayed: "neutral", failed: "danger", dead: "danger", completed: "success" } as const;
const Jobs = ({ jobs, more }: Schema["OperatorAccessJobs"]) => (
  <Rows
    title="Background jobs"
    rows={jobs}
    empty="No job of this business is in the queues now."
    {...(more && { note: "There are older jobs that are not shown." })}
    columns={[
      ["Job", ({ name, queue }) => <span className="wrap-anywhere">{name}<span className="block xsmall muted">{queue}</span></span>],
      ["Status", ({ status }) => <Badge tone={jobTones[status]}>{sentence(status)}</Badge>],
      ["Attempts", ({ attempts, maxAttempts }) => `${number(attempts)} of ${number(maxAttempts)}`],
      ["Error", ({ errorCode }) => code(errorCode)],
      ["Created", ({ createdAt }) => at(createdAt)],
      ["Finished", ({ finishedAt }) => at(finishedAt)],
    ]}
  />
);

const invoiceTones = { OPEN: "warning", PAID: "success", VOID: "neutral", UNCOLLECTIBLE: "danger" } as const;
const Billing = ({ planName, subscriptionState, contact, invoices }: Schema["OperatorAccessBilling"]) => (
  <>
    <KeyValues
      pairs={[
        ["Plan", planName],
        ["Subscription", <SubscriptionBadge key="subscription" state={subscriptionState} />],
        ["Billing contact", contact && <span key="contact" className="wrap-anywhere">{contact.name}<span className="block xsmall muted">{contact.email}</span></span>],
      ]}
    />
    <Rows
      title="Invoices"
      rows={invoices}
      empty="No invoices yet."
      columns={[
        ["Invoice", ({ number: name }) => name ?? "No number"],
        ["Status", ({ status }) => <Badge tone={invoiceTones[status]}>{sentence(status)}</Badge>],
        ["Total", ({ totalMinor, currency }) => money(totalMinor, currency)],
        ["Unpaid", ({ dueMinor, currency }) => money(dueMinor, currency)],
        ["Issued", ({ issuedAt }) => date(issuedAt)],
      ]}
    />
  </>
);

/** What one approved scope shows. */
export const ScopeContent = ({ view: { configuration, integrations, jobs, billing } }: { view: AccessView }) => (
  <div className="stack-lg">
    {configuration && <Configuration {...configuration} />}
    {integrations && <Integrations {...integrations} />}
    {jobs && <Jobs {...jobs} />}
    {billing && <Billing {...billing} />}
    {!configuration && !integrations && !jobs && !billing && <Callout tone="neutral">There is nothing to show.</Callout>}
  </div>
);
