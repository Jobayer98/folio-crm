"use client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, Columns3, Download, Ellipsis, ListFilter, Search, SearchX } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { CheckMenu, Menu, type MenuEntry, useToast } from "../overlays";
import { Button, ErrorState, Icon, RefreshFailure, Skeleton, State } from "../ui";
import { api, csv, failureText } from "../../lib/api";
import { number } from "../../lib/format";
import { type TableSpec, datePresets, datesAhead, pageSizes, useView, viewQuery } from "./view";

export interface Column<Row> {
  key: string;
  label: string;
  render: (row: Row) => ReactNode;
  /** The server's name of this order; the column then sorts both ways. */
  sort?: string;
  numeric?: boolean;
  /** Left out until chosen. */
  hidden?: boolean;
}
export interface Filter {
  /** The server's name of the filter. */
  name: string;
  label: string;
  options: ReadonlyArray<{ value: string; label: string }>;
}
export interface TableConfig<Row> extends Omit<TableSpec, "filters" | "columns" | "sorts"> {
  label: string;
  /** The operation that lists the rows; `/export` after it gives the same rows as CSV. */
  path: string;
  exportName?: string;
  columns: ReadonlyArray<Column<Row>>;
  search?: string;
  dateLabel?: string;
  rowKey: (row: Row) => string;
  rowName: (row: Row) => string;
  rowHref?: (row: Row) => string;
  rowActions?: (row: Row) => readonly MenuEntry[];
  empty: { icon: LucideIcon; title: string; text: string };
}
interface Answer<Row> {
  data: Row[];
  /** How many matching rows can be paged through. */
  total: number;
  /** Others match beyond them. */
  more: boolean;
}

/** The parts of a table's address handling that do not change while it is shown. */
export const specOf = <Row,>({ columns, defaultSort, defaultSize, dateAhead }: TableConfig<Row>, filters: readonly string[]): TableSpec => ({
  filters,
  defaultSort,
  defaultSize,
  dateAhead: dateAhead ?? false,
  columns: { all: columns.map(({ key }) => key), shown: columns.filter(({ hidden }) => !hidden).map(({ key }) => key) },
  sorts: columns.flatMap(({ sort }) => (sort ? [sort, `-${sort}`] : [])),
});

/** A list with search, filters, sorting, choice of columns, pages and CSV. The server does all of it but the columns. */
export function DataTable<Row>({ config, spec, filters }: { config: TableConfig<Row>; spec: TableSpec; filters: readonly Filter[] }) {
  const { view, change, clear, filtered } = useView(spec);
  const router = useRouter();
  const asked = viewQuery(view);
  asked.set("page", String(view.page));
  asked.set("limit", String(view.size));
  const query = useQuery({
    queryKey: ["table", config.path, asked.toString()],
    queryFn: ({ signal }) => api<Answer<Row>>("GET", `${config.path}?${asked}`, { signal }),
    placeholderData: keepPreviousData,
  });
  const answer = query.data;
  const pages = answer ? Math.max(1, Math.ceil(answer.total / view.size)) : 1;
  const beyond = answer !== undefined && !query.isPlaceholderData && answer.total > 0 && view.page > pages;
  useEffect(() => {
    // Rows went away, or the address is an old one: the last page there is.
    if (beyond) change({ page: pages });
  }, [beyond, change, pages]);

  const shown = config.columns.filter(({ key }) => view.columns.includes(key));
  const first = config.columns[0];
  const span = shown.length + (config.rowActions ? 1 : 0);

  return (
    <div className="panel table-panel">
      <div className="toolbar">
        {config.search && <SearchBox key={view.search ? "searched" : "empty"} placeholder={config.search} value={view.search} onChange={(search) => change({ search })} />}
        {filters.map(({ name, label, options }) => {
          const chosen = view.filters[name] ?? [];
          return (
            <CheckMenu
              key={name}
              title={label}
              options={options}
              chosen={chosen}
              onChange={(next) => change({ [name]: next })}
              trigger={
                <Button small icon={ListFilter} className="filter-btn" data-active={chosen.length > 0}>
                  {label}
                  {chosen.length > 0 && (
                    <span className="count">
                      {chosen.length}
                      <span className="sr-only"> chosen</span>
                    </span>
                  )}
                </Button>
              }
            />
          );
        })}
        {config.dateLabel && (
          <span className="daterange">
            <select className="select" aria-label={config.dateLabel} value={view.date} onChange={(event) => change({ date: event.target.value, from: null, to: null })}>
              <option value="">{config.dateLabel}: any time</option>
              {(config.dateAhead ? datesAhead : datePresets).map(({ value, label }) => (
                <option key={value} value={value}>
                  {config.dateLabel}: {label}
                </option>
              ))}
              <option value="custom">{config.dateLabel}: own dates</option>
            </select>
            {view.date === "custom" && (
              <>
                <input className="input" type="date" aria-label="From" value={view.from} max={view.to || undefined} onChange={(event) => change({ from: event.target.value })} />
                <span className="muted">to</span>
                <input className="input" type="date" aria-label="To" value={view.to} min={view.from || undefined} onChange={(event) => change({ to: event.target.value })} />
              </>
            )}
          </span>
        )}
        {filtered && (
          <Button small variant="ghost" onClick={clear}>
            Clear
          </Button>
        )}
        <span className="tools">
          <CheckMenu
            title="Show columns"
            options={config.columns.map(({ key, label }) => ({ value: key, label, fixed: key === first?.key }))}
            chosen={view.columns}
            onChange={(next) => change({ columns: sameColumns(next, spec.columns.shown) ? null : next })}
            trigger={
              <Button small icon={Columns3}>
                Columns
              </Button>
            }
          />
          {config.exportName && <ExportButton path={config.path} name={config.exportName} query={viewQuery(view)} disabled={answer?.total === 0} />}
        </span>
      </div>

      {query.isError && answer && (
        <div className="panel-body">
          <RefreshFailure what="This list" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
        </div>
      )}
      {query.isError && !answer ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
      ) : answer?.data.length === 0 && !beyond ? (
        filtered ? (
          <State icon={SearchX} title="No matches" action={<Button onClick={clear}>Clear search and filters</Button>}>
            Nothing fits the current search and filters.
          </State>
        ) : (
          <State icon={config.empty.icon} title={config.empty.title}>
            {config.empty.text}
          </State>
        )
      ) : (
        <>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table scrolls sideways, and the keyboard must be able to. */}
          <section className="table-wrap" tabIndex={0} aria-label={config.label} aria-busy={query.isFetching}>
            <table className="table stack-table">
              <caption className="sr-only">{config.label}</caption>
              <thead>
                <tr>
                  {shown.map((column) => (
                    <HeadCell key={column.key} column={column} sort={view.sort} onSort={(sort) => change({ sort: sort === spec.defaultSort ? null : sort })} />
                  ))}
                  {config.rowActions && (
                    <th scope="col" className="col-actions">
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {!answer
                  ? Array.from({ length: view.size }, (_, index) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: placeholders are all alike.
                      <tr key={index}>
                        <td colSpan={span}>
                          <Skeleton width={`${50 + ((index * 17) % 45)}%`} height={14} />
                        </td>
                      </tr>
                    ))
                  : answer.data.map((row) => {
                      const href = config.rowHref?.(row);
                      return (
                        // The first cell holds a real link; the row is a larger target for the mouse.
                        <tr
                          key={config.rowKey(row)}
                          data-href={href}
                          onClick={(event) => {
                            // React also reports clicks in the row's open menu, which lies outside the row.
                            if (!event.currentTarget.contains(event.target as Element)) return;
                            if (href && !(event.target as Element).closest("a, button, input, label, select") && !window.getSelection()?.toString()) router.push(href);
                          }}
                        >
                          {shown.map((column) => (
                            <td key={column.key} data-label={column.label} className={`${column.numeric ? "col-num" : ""} ${column === first ? "cell-primary" : ""}`}>
                              {column === first && href ? <Link href={href}>{column.render(row)}</Link> : column.render(row)}
                            </td>
                          ))}
                          {config.rowActions && (
                            <td className="col-actions">
                              <Menu label={`Actions for ${config.rowName(row)}`} items={config.rowActions(row)} trigger={<Button variant="ghost" small icon={Ellipsis} aria-label={`Actions for ${config.rowName(row)}`} />} />
                            </td>
                          )}
                        </tr>
                      );
                    })}
              </tbody>
            </table>
            {!answer && (
              <span className="sr-only" role="status">
                Loading
              </span>
            )}
          </section>
          {answer && <Pager answer={answer} page={Math.min(view.page, pages)} pages={pages} size={view.size} onChange={change} />}
        </>
      )}
    </div>
  );
}

const sameColumns = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((key) => b.includes(key));

function HeadCell<Row>({ column, sort, onSort }: { column: Column<Row>; sort: string; onSort: (sort: string) => void }) {
  const className = column.numeric ? "col-num" : undefined;
  if (!column.sort)
    return (
      <th scope="col" className={className}>
        {column.label}
      </th>
    );
  const direction = sort === column.sort ? "ascending" : sort === `-${column.sort}` ? "descending" : "none";
  return (
    <th scope="col" className={className} aria-sort={direction}>
      <button type="button" className="th-sort" onClick={() => onSort(direction === "descending" ? (column.sort ?? "") : `-${column.sort}`)}>
        {column.label}
        <Icon of={direction === "ascending" ? ArrowUp : direction === "descending" ? ArrowDown : ChevronsUpDown} />
      </button>
    </th>
  );
}

/** Typing asks the server once it pauses. */
function SearchBox({ placeholder, value, onChange }: { placeholder: string; value: string; onChange: (value: string) => void }) {
  const [text, setText] = useState(value);
  const send = useRef(onChange);
  useEffect(() => {
    send.current = onChange;
  });
  useEffect(() => {
    if (text === value) return;
    const timer = setTimeout(() => send.current(text), 300);
    return () => clearTimeout(timer);
  }, [text, value]);
  return (
    <span className="search input-icon">
      <Icon of={Search} />
      <input className="input" type="search" aria-label={placeholder} placeholder={placeholder} maxLength={100} value={text} onChange={(event) => setText(event.target.value)} />
    </span>
  );
}

function Pager<Row>({ answer, page, pages, size, onChange }: { answer: Answer<Row>; page: number; pages: number; size: number; onChange: (patch: Record<string, number>) => void }) {
  const from = (page - 1) * size + 1;
  const near = Array.from({ length: pages }, (_, index) => index + 1).filter((number) => number === 1 || number === pages || Math.abs(number - page) <= 1);
  return (
    <div className="pager">
      <span aria-live="polite">
        {number(from)}–{number(from + answer.data.length - 1)} of {number(answer.total)}
        {answer.more && "+. Narrow the filters to reach the others."}
      </span>
      <div className="row-wrap">
        <label className="row">
          Rows
          <select className="select" value={size} onChange={(event) => onChange({ size: Number(event.target.value) })}>
            {pageSizes.map((choice) => (
              <option key={choice}>{choice}</option>
            ))}
          </select>
        </label>
        <nav className="pages" aria-label="Pages">
          <button type="button" className="btn btn-sm" aria-label="Previous page" disabled={page === 1} onClick={() => onChange({ page: page - 1 })}>
            <Icon of={ChevronLeft} />
          </button>
          {near.map((number, index) => (
            <span key={number} className="row">
              {index > 0 && number - (near[index - 1] ?? 0) > 1 && <span aria-hidden="true">…</span>}
              <button type="button" className="btn btn-sm" aria-label={`Page ${number}`} aria-current={number === page ? "page" : undefined} onClick={() => number !== page && onChange({ page: number })}>
                {number}
              </button>
            </span>
          ))}
          <button type="button" className="btn btn-sm" aria-label="Next page" disabled={page === pages} onClick={() => onChange({ page: page + 1 })}>
            <Icon of={ChevronRight} />
          </button>
        </nav>
      </div>
    </div>
  );
}

/** Downloads what the page shows as CSV and says how much there was. */
export function ExportButton({ path, name, query, disabled, label = "Export", small = true }: { path: string; name: string; query: URLSearchParams; disabled: boolean; label?: string; small?: boolean }) {
  const [pending, setPending] = useState(false);
  const toast = useToast();
  async function download() {
    setPending(true);
    try {
      const file = await csv(`${path}/export?${query}`);
      const url = URL.createObjectURL(new Blob([`\uFEFF${file.text}`], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      if (file.complete) toast("Export ready", { detail: `${number(file.rows)} ${file.rows === 1 ? "row" : "rows"}.` });
      else toast("Export is not complete", { tone: "info", detail: `It stops at ${number(file.rows)} rows. Narrow the filters to get the rest.` });
    } catch (error) {
      toast("Export failed", { tone: "danger", detail: failureText(error) });
    } finally {
      setPending(false);
    }
  }
  return (
    <Button small={small} icon={Download} pending={pending} pendingLabel="Exporting…" disabled={disabled} onClick={download}>
      {label}
    </Button>
  );
}
