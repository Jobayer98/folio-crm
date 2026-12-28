"use client";
import { useQuery } from "@tanstack/react-query";
import { Check, Package } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Fragment, type ReactNode } from "react";
import { ErrorState, Icon, Loading, PageHeader, Panel, RefreshFailure, Skeleton, State } from "../../components/ui";
import { type Schema, api } from "../../lib/api";
import { Page } from "../shell/public";
import { type Catalogue, addonGain, addonPrices, limitText, priceText, trialText, useCatalogue } from "./data";

type Compared = Schema["OperatorComparedPlan"];
interface Line {
  label: string;
  /** What is compared, as text. */
  value: (plan: Compared) => string;
  render?: (value: string) => ReactNode;
}

/** Plans side by side. */
export function ComparePage() {
  return (
    <Page title="Compare plans" permission="plans.view" parent={{ label: "Plans & Packages", href: "/plans" }}>
      <Comparison />
    </Page>
  );
}

const sections = (catalogue: Catalogue, columns: readonly Compared[]): Array<{ title: string; lines: Line[] }> => {
  const { modules, entitlements } = catalogue;
  const limits = (wanted: (kind: Catalogue["entitlements"][number]["kind"]) => boolean): Line[] =>
    entitlements.filter(({ kind }) => wanted(kind)).map(({ key, name, kind }) => ({ label: kind === "QUOTA" ? `${name} a month` : name, value: ({ contents }) => limitText(key, contents.entitlements[key] ?? 0) }));
  const addons = [...new Set(columns.flatMap(({ contents }) => contents.addons.map(({ name }) => name)))];
  return [
    {
      title: "Price per seat",
      lines: [
        { label: "Per month", value: ({ contents, currency }) => priceText(contents.monthlyMinor, currency), render: (value) => <strong>{value}</strong> },
        { label: "Per year", value: ({ contents, currency }) => priceText(contents.yearlyMinor, currency) },
        { label: "Trial", value: ({ contents }) => trialText(contents.trialDays) },
      ],
    },
    { title: "Modules", lines: modules.map(({ key, name }) => ({ label: name, value: ({ contents }) => (contents.modules.includes(key) ? "Included" : "Not included"), render: tick })) },
    { title: "Features", lines: limits((kind) => kind === "NUMBER") },
    { title: "Usage limits", lines: limits((kind) => kind !== "NUMBER") },
    ...(addons.length > 0
      ? [
          {
            title: "Add-ons",
            lines: addons.map((name) => ({
              label: name,
              value: ({ contents, currency }: Compared) => {
                const found = contents.addons.find((addon) => addon.name === name);
                return found ? `${addonGain(found, catalogue)}, ${addonPrices(found, currency)}` : "Not offered";
              },
            })),
          },
        ]
      : []),
  ];
};
const tick = (value: string) =>
  value === "Included" ? (
    <span className="tick">
      <Icon of={Check} />
      <span className="sr-only">Included</span>
    </span>
  ) : (
    <span className="muted">
      <span aria-hidden="true">—</span>
      <span className="sr-only">{value}</span>
    </span>
  );

function Comparison() {
  const drafts = useSearchParams().get("drafts") === "true";
  const catalogue = useCatalogue();
  const plans = useQuery({ queryKey: ["plans-comparison", drafts], queryFn: ({ signal }) => api<Schema["OperatorPlanComparisonResponse"]>("GET", `plans-comparison?drafts=${drafts}`, { signal }) });
  const columns = plans.data?.data;
  const failed = [plans, catalogue].find((query) => query.isError);
  const retry = () => Promise.all([plans.refetch(), catalogue.refetch()]);
  return (
    <>
      <PageHeader
        title="Compare plans"
        description={drafts ? "As it would be if every draft were published." : "What is on offer now. Rows with a dot differ between plans."}
        actions={
          <nav className="segmented" aria-label="Versions shown">
            <Link href="/plans/compare" replace aria-current={drafts ? undefined : "page"}>
              Published
            </Link>
            <Link href="/plans/compare?drafts=true" replace aria-current={drafts ? "page" : undefined}>
              With drafts
            </Link>
          </nav>
        }
      />
      {columns && catalogue.data ? (
        <>
          {failed && <RefreshFailure what="This comparison" error={failed.error} onRetry={retry} retrying={plans.isFetching} />}
          <Panel flush>
            {columns.length === 0 ? (
              <State icon={Package} title="Nothing to compare">
                No plan is on offer.
              </State>
            ) : (
              <Matrix columns={columns} catalogue={catalogue.data} />
            )}
          </Panel>
        </>
      ) : failed ? (
        <div className="panel">
          <ErrorState error={failed.error} onRetry={retry} retrying={plans.isFetching || catalogue.isFetching} />
        </div>
      ) : (
        <Panel>
          <Loading>
            {[60, 82, 74, 90, 66, 78, 58, 84].map((width) => (
              <Skeleton key={width} width={`${width}%`} height={14} />
            ))}
          </Loading>
        </Panel>
      )}
    </>
  );
}

const Matrix = ({ columns, catalogue }: { columns: readonly Compared[]; catalogue: Catalogue }) => (
  // biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table scrolls sideways, and the keyboard must be able to.
  <section className="table-wrap" tabIndex={0} aria-label="Plan comparison">
    <table className="table matrix">
      <caption className="sr-only">Plan comparison</caption>
      <thead>
        <tr>
          <th scope="col">Plan</th>
          {columns.map(({ code, isDefault, contents }) => (
            <th key={code} scope="col">
              <Link href={`/plans/${code}`}>{contents.name}</Link>
              <span className="matrix-sub">
                v{contents.number}
                {contents.state === "DRAFT" && " · draft"}
                {isDefault && " · default"}
              </span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sections(catalogue, columns).map(({ title, lines }) => (
          <Fragment key={title}>
            <tr className="matrix-section">
              <th scope="rowgroup" colSpan={columns.length + 1}>
                {title}
              </th>
            </tr>
            {lines.map(({ label, value, render }) => {
              const values = columns.map((plan) => ({ code: plan.code, text: value(plan) }));
              const differs = new Set(values.map(({ text }) => text)).size > 1;
              return (
                <tr key={label} data-differs={differs || undefined}>
                  <th scope="row">
                    {label}
                    {differs && <span className="sr-only"> (differs)</span>}
                  </th>
                  {values.map(({ code, text }) => (
                    <td key={code} className="num">
                      {render ? render(text) : <span className={text.startsWith("Not ") ? "muted" : undefined}>{text}</span>}
                    </td>
                  ))}
                </tr>
              );
            })}
          </Fragment>
        ))}
      </tbody>
    </table>
  </section>
);
