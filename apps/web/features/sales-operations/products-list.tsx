"use client";
import { ArrowDown, ArrowUp, Ellipsis, Package, Plus } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { PageSizeSelect } from "../../components/shared/page-size-select";
import { Pagination } from "../../components/shared/pagination";
import { SearchInput } from "../../components/shared/search-input";
import { TableSkeleton } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { cn } from "../../lib/cn";
import { setUrl } from "../../lib/url";
import { formatMoney } from "../sales/public";
import { failureMessage, failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { pageSizes, type Product, type ProductFilters } from "./api";
import { defaultFilters, readFilters, writeFilters } from "./filters";
import { productList } from "./labels";
import { ArchiveProductDialog, ProductDetailsDialog, RestoreProductDialog } from "./product-dialogs";
import { ProductFormDialog } from "./product-form";
import { useProductPage } from "./queries";

type Action = "open" | "edit" | "archive" | "restore";
const statusLabel = { active: "Active", archived: "Archived", all: "All" } as const;

/** The catalog: search, table (stacked rows below 768 px), numbered pages; Owners and Admins add, edit and archive. */
export function ProductsList() {
  const workspaceId = useWorkspaceId();
  const pathname = usePathname();
  const params = useSearchParams();
  const filters = useMemo(() => readFilters(new URLSearchParams(params.toString())), [params]);
  const membership = useMembership(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  const page = useProductPage(workspaceId, filters);
  const canManage = Boolean(membership.data?.permissions.includes("products.manage"));
  const currency = settings.data?.currency ?? "";
  const [creating, setCreating] = useState(false);
  const [target, setTarget] = useState<{ product: Product; action: Action } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  // What opened the dialog: focus goes back to it.
  const opener = useRef<HTMLElement | null>(null);

  // A new filter, sort or page size starts again at page 1. Typing replaces the history entry, so Back does not step
  // through every search term.
  const setFilters = (next: Partial<ProductFilters>, mode: "push" | "replace" = "push") =>
    setUrl(`${pathname}${writeFilters({ ...filters, page: 1, ...next })}`, mode);
  const [search, setSearch] = useState(filters.q);
  useEffect(() => setSearch(filters.q), [filters.q]);
  const applySearch = useRef<(q: string) => void>(() => {});
  applySearch.current = (q) => setFilters({ q }, "replace");
  useEffect(() => {
    if (search.trim() === filters.q.trim()) return;
    const timer = window.setTimeout(() => applySearch.current(search.trim() ? search : ""), 300);
    return () => window.clearTimeout(timer);
  }, [search, filters.q]);

  const products = page.data?.data ?? [];
  const total = page.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / filters.limit));
  const firstRow = (filters.page - 1) * filters.limit + 1;
  // A page past the end (an old link, or the last row of the last page was archived) moves to the last page.
  const pastEnd = Boolean(page.data && products.length === 0 && total > 0 && filters.page > pageCount);
  useEffect(() => {
    if (pastEnd) setUrl(`${pathname}${writeFilters({ ...filters, page: pageCount })}`, "replace");
  }, [pastEnd, pageCount, filters, pathname]);

  const close = () => setTarget(null);
  const done = (message: string) => {
    close();
    setToast(message);
  };

  const sortHeader = (sort: ProductFilters["sort"], label: string, className?: string) => {
    const active = filters.sort === sort;
    const Arrow = filters.direction === "asc" ? ArrowUp : ArrowDown;
    return (
      <th scope="col" className={cn("px-4 py-2.5 font-medium", className)} aria-sort={active ? (filters.direction === "asc" ? "ascending" : "descending") : undefined}>
        <button
          type="button"
          onClick={() => setFilters({ sort, direction: active && filters.direction === "asc" ? "desc" : "asc" })}
          className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 align-top font-sans text-xs font-medium text-ink-muted hover:text-ink"
        >
          {label}
          {active && <Arrow className="size-3.5" aria-hidden="true" />}
        </button>
      </th>
    );
  };

  /** Products have no page of their own: the name opens the form for those who may change it, else the details. */
  const nameButton = (product: Product) => (
    <button
      type="button"
      className="record-link cursor-pointer border-0 bg-transparent p-0 text-left font-sans"
      onClick={(event) => {
        opener.current = event.currentTarget;
        setTarget({ product, action: canManage ? "edit" : "open" });
      }}
    >
      {product.name}
    </button>
  );

  const rowMenu = (product: Product) => {
    const choose = (action: Action) => () => {
      // Of the table's and the phone list's buttons, the one on screen.
      opener.current =
        [...document.querySelectorAll<HTMLButtonElement>(`[data-product-menu="${product.id}"]`)].find((button) => button.offsetParent !== null) ?? null;
      setTarget({ product, action });
    };
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${product.name}`} data-product-menu={product.id}>
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={choose("edit")}>Edit…</DropdownMenuItem>
          <DropdownMenuSeparator />
          {product.archivedAt ? (
            <DropdownMenuItem onSelect={choose("restore")}>Restore…</DropdownMenuItem>
          ) : (
            <DropdownMenuItem className="text-danger" onSelect={choose("archive")}>
              Archive…
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const stateBadge = (product: Product) => (product.archivedAt ? <Badge tone="warning">Archived</Badge> : !product.active && <Badge>Not offered</Badge>);

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title={productList.title}
        description={productList.description}
        actions={
          canManage && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              New product
            </Button>
          )
        }
      />

      <search className="flex flex-wrap items-end gap-3" aria-label="Filter products">
        <SearchInput
          id="products-search"
          label="Search products"
          placeholder="Search name or SKU"
          value={search}
          onValueChange={setSearch}
          className="min-w-0 flex-[1_1_14rem] md:max-w-sm"
        />
        <fieldset className="segmented">
          <legend className="sr-only">Status</legend>
          {(["active", "archived", "all"] as const).map((status) => (
            <button key={status} type="button" aria-pressed={filters.status === status} onClick={() => setFilters({ status })} className="segmented-item">
              {statusLabel[status]}
            </button>
          ))}
        </fieldset>
      </search>

      {failureScope(page) === "refresh" && <RefreshFailure requestId={failureReference(page.error)} onRetry={() => void page.refetch()} />}
      {failureScope(page) === "load" ? (
        <ErrorState message={failureMessage(page.error)} requestId={failureReference(page.error)} onRetry={() => void page.refetch()} />
      ) : page.isPending || settings.isPending || membership.isPending ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading products" />
          <TableSkeleton {...productList.table} />
        </div>
      ) : products.length === 0 && !pastEnd ? (
        <EmptyState
          query={filters.q}
          status={filters.status}
          canManage={canManage}
          onCreate={() => setCreating(true)}
          onReset={() => setFilters(filters.q ? { q: "" } : { status: defaultFilters.status })}
        />
      ) : (
        <>
          <section
            aria-busy={page.isPlaceholderData || undefined}
            aria-label="Products"
            className={cn("relative hidden min-w-0 rounded-surface border border-border-subtle bg-surface md:block", page.isPlaceholderData && "opacity-60")}
          >
            <table className="w-full border-separate border-spacing-0 text-left text-sm">
              <thead className="text-xs font-medium text-ink-subtle [&_th]:sticky [&_th]:top-(--header-height) [&_th]:z-[1] [&_th]:bg-surface [&_th]:shadow-[inset_0_-1px_0_var(--border-subtle)] [&_th:first-child]:rounded-tl-surface [&_th:last-child]:rounded-tr-surface">
                <tr>
                  {sortHeader("name", "Name")}
                  {sortHeader("sku", "SKU")}
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Unit
                  </th>
                  {sortHeader("unitPrice", "Price", "text-right [&>button]:flex-row-reverse")}
                  {canManage && (
                    <th scope="col" className="w-14 px-2 py-2.5 font-medium">
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {products.map((product) => (
                  <tr
                    key={product.id}
                    className="align-middle transition-colors duration-(--motion-fast) ease-standard hover:bg-surface-subtle motion-reduce:transition-none [&>td]:border-b [&>td]:border-border-subtle last:[&>td]:border-b-0"
                  >
                    <td className="max-w-md px-4 py-3 [overflow-wrap:anywhere]">
                      <span className="flex flex-wrap items-center gap-2">
                        {nameButton(product)}
                        {stateBadge(product)}
                      </span>
                      {product.description && <span className="line-clamp-1 text-sm text-ink-muted">{product.description}</span>}
                    </td>
                    <td className="max-w-48 px-4 py-3 text-ink-muted [overflow-wrap:anywhere]">{product.sku}</td>
                    <td className="max-w-48 px-4 py-3 text-ink-muted [overflow-wrap:anywhere]">{product.unit}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">{formatMoney(product.unitPrice, currency)}</td>
                    {canManage && <td className="px-2 py-2">{rowMenu(product)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <ul
            aria-busy={page.isPlaceholderData || undefined}
            aria-label="Products"
            className={cn("m-0 grid list-none overflow-hidden rounded-surface border border-border-subtle bg-surface p-0 md:hidden", page.isPlaceholderData && "opacity-60")}
          >
            {products.map((product) => (
              <li key={product.id} className="flex items-start gap-2 border-t border-border-subtle px-4 py-3 first:border-t-0">
                <div className="grid min-w-0 flex-1 justify-items-start gap-0.5 [overflow-wrap:anywhere]">
                  {nameButton(product)}
                  <span className="text-sm text-ink">
                    <span className="font-medium tabular-nums">{formatMoney(product.unitPrice, currency)}</span>
                    <span className="text-ink-muted"> per {product.unit}</span>
                  </span>
                  <span className="text-sm text-ink-muted">{product.sku}</span>
                  {stateBadge(product)}
                </div>
                {canManage && rowMenu(product)}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="m-0 text-sm text-ink-muted" aria-live="polite">
              Showing {firstRow}–{firstRow + products.length - 1} of {total}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <PageSizeSelect id="products-page-size" sizes={pageSizes} value={filters.limit} onChange={(limit) => setFilters({ limit })} />
              <Pagination
                label="Product pages"
                page={filters.page}
                count={pageCount}
                disabled={page.isFetching}
                onPage={(next) => {
                  setFilters({ page: next });
                  window.scrollTo({ top: 0 });
                }}
              />
            </div>
          </div>
        </>
      )}

      {creating && (
        <ProductFormDialog workspaceId={workspaceId} currency={currency} onClose={() => setCreating(false)} onSaved={(saved) => setToast(`${saved.name} added.`)} />
      )}
      {target?.action === "open" && <ProductDetailsDialog product={target.product} currency={currency} onClose={close} />}
      {target?.action === "edit" && (
        <ProductFormDialog
          workspaceId={workspaceId}
          product={target.product}
          currency={currency}
          onClose={close}
          onSaved={(saved) => setToast(`${saved.name} saved.`)}
          returnFocusTo={opener}
        />
      )}
      {target?.action === "archive" && <ArchiveProductDialog workspaceId={workspaceId} product={target.product} onClose={close} onDone={done} returnFocusTo={opener} />}
      {target?.action === "restore" && <RestoreProductDialog workspaceId={workspaceId} product={target.product} onClose={close} onDone={done} returnFocusTo={opener} />}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

function EmptyState({
  query,
  status,
  canManage,
  onCreate,
  onReset,
}: {
  query: string;
  status: ProductFilters["status"];
  canManage: boolean;
  onCreate: () => void;
  onReset: () => void;
}) {
  const archived = status === "archived";
  const searched = { active: "Archived products were not searched.", archived: "Only archived products were searched.", all: "Check the spelling or clear the search." }[status];
  const [title, text] = query
    ? [`No products match “${query}”`, searched]
    : archived
      ? ["No archived products", "Products you archive appear here and can be restored."]
      : ["No products yet", canManage ? "Add what you sell, so everyone uses the same names and prices." : "An Owner or Admin can add what you sell."];
  return (
    <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
      <Package className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
      <h2 className="m-0 text-base font-semibold text-ink [overflow-wrap:anywhere]">{title}</h2>
      <p className="m-0 max-w-md text-sm text-ink-muted">{text}</p>
      {query || archived ? (
        <Button className="mt-2" onClick={onReset}>
          {query ? "Clear search" : "Show active products"}
        </Button>
      ) : (
        canManage && (
          <Button variant="primary" className="mt-2" onClick={onCreate}>
            New product
          </Button>
        )
      )}
    </div>
  );
}
