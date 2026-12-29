"use client";
import { ArrowRight, Ellipsis, Search, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AccessChain, AvailabilityBadge, availabilities } from "../../components/feature-access";
import { Menu } from "../../components/overlays";
import { Button, ErrorState, Icon, Loading, Metrics, PageHeader, Panel, RefreshFailure, Skeleton, State } from "../../components/ui";
import { number } from "../../lib/format";
import { Page, useSession } from "../shell/public";
import { AvailabilityDialog } from "./availability-dialog";
import { type Module, useModules } from "./data";

/** The parts Folio is made of, and who can have them. */
export function ModulesPage() {
  return (
    <Page title="Modules & Features" permission="features.view">
      <Modules />
    </Page>
  );
}

function Modules() {
  const query = useModules();
  const modules = query.data;
  return (
    <>
      <PageHeader title="Modules & Features" description="What Folio is made of. Changing availability does not change anyone’s plan or role." />
      <Panel>
        <AccessChain />
      </Panel>
      {query.isError && !modules ? (
        <div className="panel">
          <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
        </div>
      ) : (
        <>
          {query.isError && <RefreshFailure what="The modules" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
          <Metrics
            label="Modules by availability"
            items={Object.entries(availabilities).map(([value, { label }]) => ({ label, value: modules?.filter(({ availability }) => availability === value).length, hint: "modules" }))}
          />
          {modules ? <ModuleTable modules={modules} /> : <TableLoading />}
        </>
      )}
    </>
  );
}

const TableLoading = () => (
  <div className="panel">
    <div className="panel-body">
      <Loading label="Loading modules">
        <div className="stack">
          {["a", "b", "c", "d", "e", "f"].map((line) => (
            <Skeleton key={line} height={28} />
          ))}
        </div>
      </Loading>
    </div>
  </div>
);

function ModuleTable({ modules }: { modules: readonly Module[] }) {
  const { can } = useSession();
  const [text, setText] = useState("");
  const [availability, setAvailability] = useState("");
  const [changed, setChanged] = useState<Module>();
  const nameOf = (key: string) => modules.find((module) => module.key === key)?.name ?? key;
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = modules.filter((module) => (!availability || module.availability === availability) && words.every((word) => `${module.name} ${module.key} ${module.description}`.toLowerCase().includes(word)));
  return (
    <section className="panel" aria-label="Modules">
      <div className="panel-body flush">
        <div className="toolbar">
          <span className="search input-icon">
            <Icon of={Search} />
            <input className="input" type="search" autoComplete="off" aria-label="Search modules" placeholder="Search name or key" maxLength={100} value={text} onChange={({ target }) => setText(target.value)} />
          </span>
          <select className="select" aria-label="Availability" value={availability} onChange={({ target }) => setAvailability(target.value)}>
            <option value="">Every availability</option>
            {Object.entries(availabilities).map(([value, { label }]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <p className="sr-only" role="status">
          {number(shown.length)} of {number(modules.length)} modules shown
        </p>
        {shown.length === 0 ? (
          <State
            icon={Search}
            title="No module matches"
            action={
              <Button
                onClick={() => {
                  setText("");
                  setAvailability("");
                }}
              >
                Show all modules
              </Button>
            }
          >
            Try another word or availability.
          </State>
        ) : (
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a table that scrolls sideways must be reachable by keyboard.
          <section className="table-wrap" aria-label="Table of modules" tabIndex={0}>
            <table className="table stack-table">
              <thead>
                <tr>
                  <th scope="col">Module</th>
                  <th scope="col">Availability</th>
                  <th scope="col">Needs</th>
                  <th scope="col">In plans</th>
                  <th scope="col" className="col-num">
                    Businesses
                  </th>
                  <th scope="col" className="col-num">
                    Flags
                  </th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((module) => (
                  <tr key={module.key}>
                    <td data-label="Module" className="cell-primary cell-text">
                      <div>
                        <Link className="medium" href={`/modules/${module.key}`}>
                          {module.name}
                        </Link>
                        <span className="xsmall muted block">{module.description}</span>
                        <span className="xsmall muted block mono">{module.key}</span>
                      </div>
                    </td>
                    <td data-label="Availability">
                      <AvailabilityBadge availability={module.availability} />
                    </td>
                    <td data-label="Needs" className="cell-text">{module.requires.length ? module.requires.map(nameOf).join(", ") : <span className="muted">Nothing</span>}</td>
                    <td data-label="In plans" className="cell-text">{module.plans.length ? module.plans.map(({ name }) => name).join(", ") : <span className="muted">None</span>}</td>
                    <td data-label="Businesses" className="col-num">{number(module.businesses)}</td>
                    <td data-label="Flags" className="col-num">{number(module.flags)}</td>
                    <td className="col-actions">
                      <Menu
                        label={`Actions for ${module.name}`}
                        trigger={<Button variant="ghost" small icon={Ellipsis} aria-label={`Actions for ${module.name}`} />}
                        items={[
                          { label: "View module", icon: ArrowRight, href: `/modules/${module.key}` },
                          ...(can("features.manage") && module.built ? [{ label: "Change availability", icon: SlidersHorizontal, onSelect: () => setChanged(module) }] : []),
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>
      {changed && <AvailabilityDialog module={modules.find(({ key }) => key === changed.key) ?? changed} close={() => setChanged(undefined)} />}
    </section>
  );
}

