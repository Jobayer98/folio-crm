"use client";
import { ControlSkeleton, TableSkeleton } from "../../components/shared/skeletons";
import { contactList } from "./contact-columns";
import { PageSizeSelect } from "../../components/shared/page-size-select";
import { SearchInput } from "../../components/shared/search-input";
import { contactName, formatPhone } from "@folio/contracts/customers";
import { ArrowDown, ArrowUp, Ellipsis, Plus, UsersRound } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { ExportButton, ImportButton } from "../data-transfer/public";
import { PageHeader } from "../../components/shared/page-header";
import { Pagination } from "../../components/shared/pagination";
import { Toast } from "../../components/shared/toast";
import { OwnerName } from "../../components/shared/person";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { cn } from "../../lib/cn";
import { setUrl } from "../../lib/url";
import { FilterButton, UnusableFilter, isUnusableFilter } from "../analytics/public";
import { ApiFailure, failureMessage, useMembership, useWorkspaceId, failureReference, failureScope } from "../tenancy/public";
import { pageSizes, type Contact, type ContactFilters } from "./api";
import { CompanyPicker } from "./company-picker";
import { ContactActionDialogs, contactActions, type ContactAction } from "./contact-actions";
import { ContactCompany } from "./contact-company";
import { ContactFormDialog } from "./contact-form";
import { defaultContactFilters, filtersOf, isFiltered, listState, quickConditions, readContactFilters, writeFilters } from "./filters";
import { companyChoice } from "./company-choice";
import {
  ColumnsMenu,
  CustomRowFacts,
  CustomTableCells,
  ViewsBar,
  builtInView,
  customSort,
  stateOf,
  useCustomColumns,
  useViewAddress,
  useListViews,
  usePickList,
  type SavedView,
} from "../customization/public";
import { LifecycleFilter } from "./lifecycle";
import { useOwnerOptions } from "./owners";
import { useCompany, useContactPage } from "./queries";

const actionLabel: Record<ContactAction, string> = {
  edit: "Edit",
  reassign: "Reassign…",
  archive: "Archive…",
  restore: "Restore…",
};

/**
 * Contacts: toolbar with search, owner, company and status filters in the URL; table (stacked rows below 768 px);
 * numbered pages with the visible total; every state. The company column follows BR-CUS-020: a link when visible,
 * marked when archived, "Restricted company" without a link otherwise.
 */
export function ContactsList() {
  const workspaceId = useWorkspaceId();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const filters = useMemo(() => readContactFilters(new URLSearchParams(params.toString())), [params]);
  const membership = useMembership(workspaceId);
  const owners = useOwnerOptions(workspaceId);
  const stages = usePickList(workspaceId, "LIFECYCLE_STAGE");
  const custom = useCustomColumns(workspaceId, "CONTACT", filters.columns);
  const me = membership.data;
  const state = useMemo(() => listState(filters, "lastName"), [filters]);
  const views = useListViews(workspaceId, "CONTACT", filters.savedView, state);
  const page = useContactPage(workspaceId, filters, views.cleanId);
  // The company filter shows the chosen company's name, which a pasted URL does not carry.
  const filterCompany = useCompany(workspaceId, filters.companyId, Boolean(filters.companyId));
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const [target, setTarget] = useState<{ contact: Contact; action: ContactAction } | null>(null);
  const menuButton = useRef<HTMLButtonElement | null>(null);

  // Filter, status and sort changes are history entries (Back restores them); typing a search only replaces the
  // current entry. Changing a filter, the sort or the page size starts again at page 1.
  const setFilters = (next: Partial<ContactFilters>, mode: "push" | "replace" = "push") =>
    setUrl(`${pathname}${writeFilters({ ...filters, page: 1, ...next }, defaultContactFilters)}`, mode);
  // A view replaces the filter, columns and sort; the built-in list is marked when a default view would open instead.
  const openView = (view: SavedView | null, mode: "push" | "replace" = "push") =>
    setUrl(
      `${pathname}${writeFilters(
        view
          ? filtersOf(stateOf(view), view.id, filters.limit, defaultContactFilters, ["firstName", "lastName"])
          : { ...defaultContactFilters, limit: filters.limit, savedView: views.defaultView ? builtInView : "" },
        defaultContactFilters,
      )}`,
      mode,
    );
  useViewAddress(views, params.toString(), openView);

  // Search is debounced 300 ms; the query aborts when the key changes.
  const [search, setSearch] = useState(filters.q);
  useEffect(() => setSearch(filters.q), [filters.q]);
  const applySearch = useRef<(q: string) => void>(() => {});
  applySearch.current = (q) => setFilters({ q }, "replace");
  useEffect(() => {
    if (search.trim() === filters.q.trim()) return;
    const timer = window.setTimeout(() => applySearch.current(search.trim() ? search : ""), 300);
    return () => window.clearTimeout(timer);
  }, [search, filters.q]);

  const contacts = page.data?.data ?? [];
  const canCreate = Boolean(me?.permissions.includes("contacts.create"));
  const showOwnerFilter = Boolean(me && me.role !== "REP");
  const sortBy = (sort: ContactFilters["sort"]) =>
    setFilters({ sort, direction: filters.sort === sort && filters.direction === "asc" ? "desc" : "asc" });

  const ownerOptions = [
    { value: "", label: "Any owner" },
    ...(me ? [{ value: me.membershipId, label: "Me" }] : []),
    ...owners.options.filter((o) => o.value !== me?.membershipId),
    ...(owners.canUnassign ? [{ value: "unassigned", label: "Unassigned" }] : []),
  ];
  const ownerLabel = (contact: Contact) =>
    contact.ownerName ? `${contact.ownerName}${contact.ownerMembershipId === me?.membershipId ? " (you)" : ""}` : null;

  const sortHeader = (sort: ContactFilters["sort"], label: string) => {
    const active = filters.sort === sort;
    return (
      <th
        scope="col"
        className="px-4 py-2.5 font-medium"
        aria-sort={active ? (filters.direction === "asc" ? "ascending" : "descending") : undefined}
      >
        <button
          type="button"
          onClick={() => sortBy(sort)}
          className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 font-sans text-xs font-medium text-ink-muted hover:text-ink"
        >
          {label}
          {active &&
            (filters.direction === "asc" ? (
              <ArrowUp className="size-3.5" aria-hidden="true" />
            ) : (
              <ArrowDown className="size-3.5" aria-hidden="true" />
            ))}
        </button>
      </th>
    );
  };

  const rowMenu = (contact: Contact) => {
    const actions = contactActions(me?.permissions, contact);
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={`Actions for ${contactName(contact)}`}
            data-contact-menu={contact.id}
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link href={`/w/${workspaceId}/contacts/${contact.id}`}>Open</Link>
          </DropdownMenuItem>
          {actions.map((action) => (
            <span key={action} className="contents">
              {(action === "archive" || action === "restore") && actions.length > 1 && <DropdownMenuSeparator />}
              <DropdownMenuItem
                className={cn(action === "archive" && "text-danger")}
                onSelect={() => {
                  // Focus returns to this row's visible menu button when the dialog closes.
                  menuButton.current =
                    [...document.querySelectorAll<HTMLButtonElement>(`[data-contact-menu="${contact.id}"]`)].find(
                      (button) => button.offsetParent !== null,
                    ) ?? null;
                  setTarget({ contact, action });
                }}
              >
                {actionLabel[action]}
              </DropdownMenuItem>
            </span>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const archivedFilter = filters.status === "archived";
  const total = page.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / filters.limit));
  const firstRow = (filters.page - 1) * filters.limit + 1;
  // A page past the end (an old link, or the last row of the last page was archived) moves to the last page.
  const pastEnd = Boolean(page.data && page.data.data.length === 0 && total > 0 && filters.page > pageCount);
  useEffect(() => {
    if (pastEnd) setUrl(`${pathname}${writeFilters({ ...filters, page: pageCount }, defaultContactFilters)}`, "replace");
  }, [pastEnd, pageCount, filters, pathname]);
  // The name picked in the filter is shown at once; a pasted URL carries only the ID, so its name is fetched, with a
  // skeleton in place of the control until then (it has no truthful value to show yet).
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const companyFilterLabel = filters.companyId
    ? (filterCompany.data?.name ??
      (picked?.id === filters.companyId ? picked.name : filterCompany.isError ? "Unavailable company" : undefined))
    : undefined;
  const companyFilterLoading = Boolean(filters.companyId) && companyFilterLabel === undefined;

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title="Contacts"
        actions={
          <>
            <ImportButton workspaceId={workspaceId} entity="CONTACT" permissions={me?.permissions} />
            <ExportButton
              workspaceId={workspaceId}
              entity="CONTACT"
              permissions={me?.permissions}
              list={{ filter: state.filter, q: filters.q, archived: ({ active: "false", archived: "true", all: "all" } as const)[filters.status], sort: state.sort }}
              total={page.data?.total}
              shown={[...["firstName", "lastName", "email", "phone", "jobTitle", "company", "lifecycleStage", "owner", "createdAt"], ...filters.columns.map((key) => `custom.${key}`)]}
              viewName={views.active?.name}
              onDone={setToast}
            />
            {canCreate && (
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus aria-hidden="true" />
                New contact
              </Button>
            )}
          </>
        }
      />

      <ViewsBar
        views={views}
        allLabel="All contacts"
        noun="contacts"
        onOpen={(view) => openView(view)}
        onDone={setToast}
        needsAttention={page.data?.view?.needsAttention ? page.data.view : undefined}
      />

      <search className="flex flex-wrap items-end gap-3" aria-label="Filter contacts">
        <SearchInput
          id="contacts-search"
          label="Search contacts"
          placeholder="Search name or email"
          value={search}
          onValueChange={setSearch}
          className="min-w-0 flex-[1_1_14rem] md:max-w-sm"
        />
        {membership.isPending && !filters.filter && (
          <div aria-hidden="true" className="w-full md:w-48">
            <ControlSkeleton kind="select" text="Any owner" />
          </div>
        )}
        {showOwnerFilter && !filters.filter && (
          <ComboboxField
            id="contacts-owner"
            label="Owner"
            hideLabel
            className="w-full md:w-48"
            value={filters.owner}
            onChange={(owner) => setFilters({ owner })}
            options={ownerOptions}
            searchPlaceholder="Search members"
            emptyText="No member matches."
          />
        )}
        {filters.filter ? null : companyFilterLoading ? (
          <div className="w-full md:w-48">
            <p role="status" className="sr-only">
              Loading the company filter…
            </p>
            <ControlSkeleton kind="select" />
          </div>
        ) : (
          <CompanyPicker
            workspaceId={workspaceId}
            id="contacts-company"
            label="Company"
            hideLabel
            className="w-full md:w-48"
            value={filters.companyId}
            selectedLabel={companyFilterLabel}
            onChange={(companyId, name) => {
              setPicked(companyId ? { id: companyId, name } : null);
              setFilters({ companyId });
            }}
            emptyLabel="Any company"
          />
        )}
        {!filters.filter && (
          <LifecycleFilter
            id="contacts-lifecycle-stage"
            workspaceId={workspaceId}
            value={filters.lifecycleStage}
            onChange={(lifecycleStage) => setFilters({ lifecycleStage })}
          />
        )}
        <FilterButton
          workspaceId={workspaceId}
          entity="contacts"
          value={filters.filter}
          quick={quickConditions(filters)}
          members={owners.options}
          membersLoading={!owners.ready}
          company={companyChoice}
          onApply={(filter) => setFilters({ owner: "", companyId: "", lifecycleStage: "", filter })}
        />
        <ColumnsMenu workspaceId={workspaceId} entity="CONTACT" chosen={filters.columns} onChange={(columns) => setFilters({ columns })} />
        <fieldset className="segmented">
          <legend className="sr-only">Status</legend>
          {(["active", "archived", "all"] as const).map((status) => (
            <button
              key={status}
              type="button"
              aria-pressed={filters.status === status}
              onClick={() => setFilters({ status })}
              className="segmented-item"
            >
              {status === "active" ? "Active" : status === "archived" ? "Archived" : "All"}
            </button>
          ))}
        </fieldset>
        {(isFiltered(filters) || filters.status !== "active") && (
          <Button
            variant="ghost"
            onClick={() =>
              setUrl(`${pathname}${writeFilters({ ...defaultContactFilters, limit: filters.limit, columns: filters.columns, savedView: filters.savedView }, defaultContactFilters)}`)
            }
          >
            Clear filters
          </Button>
        )}
      </search>

      {failureScope(page) === "refresh" && (
        <RefreshFailure requestId={failureReference(page.error)} onRetry={() => void page.refetch()} />
      )}
      {filters.filter && isUnusableFilter(page.error) ? (
        <UnusableFilter onClear={() => setFilters({ filter: "" })} />
      ) : failureScope(page) === "load" ? (
        <ErrorState
          message={failureMessage(page.error)}
          requestId={page.error instanceof ApiFailure ? page.error.requestId : undefined}
          onRetry={() => void page.refetch()}
        />
      ) : page.isPending ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading contacts" />
          <TableSkeleton {...contactList.table} />
        </div>
      ) : contacts.length === 0 && !pastEnd ? (
        <EmptyState
          kind={isFiltered(filters) ? "filtered" : archivedFilter ? "archived" : "empty"}
          query={filters.q}
          canCreate={canCreate}
          onCreate={() => setCreating(true)}
          onReset={() =>
            setUrl(
              isFiltered(filters)
                ? `${pathname}${writeFilters({ ...defaultContactFilters, status: filters.status, columns: filters.columns, savedView: filters.savedView }, defaultContactFilters)}`
                : pathname,
            )
          }
        />
      ) : (
        <>
          <section
            aria-busy={page.isPlaceholderData || undefined}
            aria-label="Contacts"
            // No own scroll box: the page scrolls, and the header cells stick below the app header. The table fits
            // from 768 px because Email shows from 1024 px and Phone from 1280 px (both stay on the detail page).
            className={cn(
              "relative hidden min-w-0 rounded-surface border border-border-subtle bg-surface md:block",
              page.isPlaceholderData && "opacity-60",
            )}
          >
            <table className="w-full border-separate border-spacing-0 text-left text-sm">
              <thead className="text-xs font-medium text-ink-subtle [&_th]:sticky [&_th]:top-(--header-height) [&_th]:z-[1] [&_th]:bg-surface [&_th]:shadow-[inset_0_-1px_0_var(--border-subtle)] [&_th:first-child]:rounded-tl-surface [&_th:last-child]:rounded-tr-surface">
                <tr>
                  {sortHeader("name", "Name")}
                  <th scope="col" className="hidden px-4 py-2.5 font-medium lg:table-cell">
                    Email
                  </th>
                  <th scope="col" className="hidden px-4 py-2.5 font-medium xl:table-cell">
                    Phone
                  </th>
                  <th scope="col" className="hidden px-4 py-2.5 font-medium xl:table-cell">
                    Stage
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Company
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    Owner
                  </th>
                  {custom.columns.map((field) =>
                    custom.sortable(field) ? (
                      <Fragment key={field.id}>{sortHeader(customSort(field.key), field.label)}</Fragment>
                    ) : (
                      <th key={field.id} scope="col" className="px-4 py-2.5 font-medium">
                        {field.label}
                      </th>
                    ),
                  )}
                  <th scope="col" className="w-14 px-2 py-2.5 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {contacts.map((contact) => (
                  <tr key={contact.id} className="align-middle transition-colors duration-(--motion-fast) ease-standard hover:bg-surface-subtle motion-reduce:transition-none [&>td]:border-b [&>td]:border-border-subtle last:[&>td]:border-b-0">
                    <td className="max-w-md px-4 py-3 [overflow-wrap:anywhere]">
                      <Link href={`/w/${workspaceId}/contacts/${contact.id}`} className="record-link">
                        {contactName(contact)}
                      </Link>
                      {contact.archivedAt && (
                        <Badge tone="warning" className="ml-2 align-middle">
                          Archived
                        </Badge>
                      )}
                      {contact.jobTitle && <div className="text-meta text-ink-subtle">{contact.jobTitle}</div>}
                    </td>
                    <td className="hidden max-w-64 px-4 py-3 text-ink-muted [overflow-wrap:anywhere] lg:table-cell">
                      {contact.email ?? "—"}
                    </td>
                    <td className="hidden px-4 py-3 whitespace-nowrap text-ink-muted xl:table-cell">
                      {contact.phone ? formatPhone(contact.phone) : "—"}
                    </td>
                    <td className="hidden max-w-48 px-4 py-3 text-ink-muted [overflow-wrap:anywhere] xl:table-cell">
                      {stages.label(contact.lifecycleStage) ?? "—"}
                    </td>
                    <td className="max-w-56 px-4 py-3 [overflow-wrap:anywhere]">
                      <ContactCompany workspaceId={workspaceId} contact={contact} quiet />
                    </td>
                    <td className="max-w-56 px-4 py-3 [overflow-wrap:anywhere]">
                      <OwnerName name={ownerLabel(contact)} />
                    </td>
                    <CustomTableCells columns={custom.columns} values={contact.customFields} currency={custom.currency} />
                    <td className="px-2 py-2">{rowMenu(contact)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <ul
            aria-busy={page.isPlaceholderData || undefined}
            aria-label="Contacts"
            className={cn(
              "m-0 grid list-none overflow-hidden rounded-surface border border-border-subtle bg-surface p-0 md:hidden",
              page.isPlaceholderData && "opacity-60",
            )}
          >
            {contacts.map((contact) => (
              <li key={contact.id} className="flex items-start gap-2 border-t border-border-subtle px-4 py-3 first:border-t-0">
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <Link href={`/w/${workspaceId}/contacts/${contact.id}`} className="record-link">
                    {contactName(contact)}
                  </Link>
                  {contact.email && <span className="text-sm text-ink-muted [overflow-wrap:anywhere]">{contact.email}</span>}
                  {contact.phone && <span className="text-sm text-ink-muted">{formatPhone(contact.phone)}</span>}
                  <span className="text-sm text-ink-muted [overflow-wrap:anywhere]">
                    <ContactCompany workspaceId={workspaceId} contact={contact} plain />
                    {" · "}
                    {ownerLabel(contact) ?? "Unassigned"}
                    {contact.lifecycleStage && ` · ${stages.label(contact.lifecycleStage)}`}
                  </span>
                  <CustomRowFacts columns={custom.columns} values={contact.customFields} currency={custom.currency} />
                  {contact.archivedAt && (
                    <span>
                      <Badge tone="warning">Archived</Badge>
                    </span>
                  )}
                </div>
                {rowMenu(contact)}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="m-0 text-sm text-ink-muted" aria-live="polite">
              Showing {firstRow}–{firstRow + contacts.length - 1} of {total}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <PageSizeSelect id="contacts-page-size" sizes={pageSizes} value={filters.limit} onChange={(limit) => setFilters({ limit })} />
              <Pagination
                label="Contact pages"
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

      <ContactFormDialog
        workspaceId={workspaceId}
        open={creating}
        onOpenChange={setCreating}
        onSaved={(contact) => router.push(`/w/${workspaceId}/contacts/${contact.id}?created=1`)}
      />
      <ContactActionDialogs
        workspaceId={workspaceId}
        contact={target?.contact ?? null}
        action={target?.action ?? null}
        onClose={() => setTarget(null)}
        returnFocusTo={menuButton}
        onDone={(message) => {
          setTarget(null);
          setToast(message);
        }}
      />
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

function EmptyState({
  kind,
  query,
  canCreate,
  onCreate,
  onReset,
}: {
  kind: "empty" | "archived" | "filtered";
  query: string;
  canCreate: boolean;
  onCreate: () => void;
  onReset: () => void;
}) {
  const content = {
    empty: { title: "No contacts yet", text: "Add the people you deal with and link them to their companies." },
    archived: { title: "No archived contacts", text: "Contacts you archive appear here and can be restored." },
    filtered: {
      title: query ? `No contacts match “${query}”` : "No contacts match these filters",
      text: "Check the spelling or clear the filters.",
    },
  }[kind];
  return (
    <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
      <UsersRound className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
      <h2 className="m-0 text-base font-semibold text-ink [overflow-wrap:anywhere]">{content.title}</h2>
      <p className="m-0 max-w-md text-sm text-ink-muted">{content.text}</p>
      <div className="mt-2">
        {kind === "empty" ? (
          canCreate && (
            <Button variant="primary" onClick={onCreate}>
              New contact
            </Button>
          )
        ) : (
          <Button onClick={onReset}>{kind === "archived" ? "Show active contacts" : "Clear filters"}</Button>
        )}
      </div>
    </div>
  );
}
