"use client";
import { Inbox as InboxIcon, MessagesSquare, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { SearchInput } from "../../components/shared/search-input";
import { SelectField } from "../../components/shared/select-field";
import { BadgeSkeleton, ControlSkeleton, TextSkeleton } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { isRecordId } from "../../lib/record-id";
import { followInPage, setUrl } from "../../lib/url";
import { zonedDay } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import type { ConversationFilter, ConversationListItem } from "./api";
import { ConversationPane } from "./conversation-pane";
import { NewEmailDialog } from "./email-composer";
import { conversationStatusLabel, conversationStatusTone, emptyView, type InboxView, inboxViews } from "./labels";
import { useChannelAccounts, useConversationCounts, useConversationList, useConversationSignal, useInboxes, useSendingAccounts } from "./queries";

interface Address {
  view: InboxView;
  /** `inbox:<id>` or `account:<id>`; empty for every inbox and mailbox. */
  box: string;
  q: string;
  conversation: string | null;
}

const readAddress = (params: URLSearchParams): Address => {
  const box = params.get("box") ?? "";
  const [kind, id] = box.split(":");
  const conversation = params.get("conversation") ?? "";
  return {
    view: inboxViews.find((view) => view.id === params.get("view"))?.id ?? "mine",
    box: (kind === "inbox" || kind === "account") && id && isRecordId(id) ? box : "",
    q: Array.from(params.get("q") ?? "")
      .slice(0, 100)
      .join(""),
    conversation: isRecordId(conversation) ? conversation : null,
  };
};

const writeAddress = ({ view, box, q, conversation }: Address) => {
  const params = new URLSearchParams();
  if (view !== "mine") params.set("view", view);
  if (box) params.set("box", box);
  if (q.trim()) params.set("q", q.trim());
  if (conversation) params.set("conversation", conversation);
  const query = params.toString();
  return query ? `?${query}` : "";
};

const scopeOf = (box: string): Pick<ConversationFilter, "inboxId" | "accountId"> => {
  const [kind, id] = box.split(":");
  return kind === "inbox" ? { inboxId: id } : kind === "account" ? { accountId: id } : {};
};

const clockFormats = new Map<string, Intl.DateTimeFormat>();
/** A list's time: the time alone for today on the workspace's clock, else the day, with the year when it is not this one. */
function listTime(iso: string, zone: string, now: number) {
  const instant = new Date(iso);
  const today = zonedDay(instant, zone) === zonedDay(new Date(now), zone);
  const thisYear = zonedDay(instant, zone).slice(0, 4) === zonedDay(new Date(now), zone).slice(0, 4);
  const options: Intl.DateTimeFormatOptions = today
    ? { hour: "numeric", minute: "2-digit", hourCycle: "h12" }
    : { day: "numeric", month: "short", ...(thisYear ? {} : { year: "numeric" }) };
  const key = `${zone}|${today}|${thisYear}`;
  let format = clockFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat("en-GB", { timeZone: zone, ...options });
    clockFormats.set(key, format);
  }
  return format
    .formatToParts(instant)
    .map((part) => (part.type === "dayPeriod" ? part.value.toUpperCase() : part.value))
    .join("");
}

export function ListSkeleton() {
  return (
    <ul aria-hidden="true" className="m-0 grid list-none p-0">
      {["w-3/5", "w-2/3", "w-1/2", "w-3/4", "w-2/5"].map((width) => (
        <li key={width} className="grid gap-2 border-t border-border-subtle px-4 py-3 first:border-t-0">
          <div className="flex items-center gap-3">
            <TextSkeleton className={cn("flex-1", width)} />
            <TextSkeleton line="h-4" className="w-10" />
          </div>
          <TextSkeleton line="h-4" className="w-4/5" />
          <div className="flex gap-2">
            <BadgeSkeleton />
            <BadgeSkeleton className="w-20" />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The inbox's shape before the first answer: the toolbar, the list and the empty reading pane. */
export function InboxSkeleton() {
  return (
    <div className="grid min-w-0 gap-4">
      <PageHeader title="Inbox" description="Email from your inboxes and your own mailbox, in one place." />
      <div aria-busy="true" className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(17rem,22rem)_minmax(0,1fr)]">
        <LoadingStatus label="Loading conversations" />
        <div aria-hidden="true" className="min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface">
          <div className="grid grid-cols-2 gap-2 border-b border-border-subtle p-3">
            <ControlSkeleton kind="select" text="Mine" />
            <ControlSkeleton kind="select" text="All inboxes" />
            <ControlSkeleton kind="search" text="Search conversations" className="col-span-2" />
          </div>
          <ListSkeleton />
        </div>
        <div aria-hidden="true" className="hidden min-h-64 rounded-surface border border-border-subtle bg-surface lg:block" />
      </div>
    </div>
  );
}

/** One conversation in a list. Without `selected`, on a record's page, it leads to the inbox. */
export function ConversationRow({ item, href, selected, zone, now }: { item: ConversationListItem; href: string; selected?: boolean; zone: string; now: number }) {
  const name = item.correspondent?.name || item.correspondent?.address || "Unknown sender";
  const where = item.inbox?.name ?? (item.account.kind === "PERSONAL" ? "Personal mailbox" : item.account.address);
  const [first, ...more] = item.links;
  return (
    <li className="border-t border-border-subtle first:border-t-0">
      <Link
        href={href}
        onClick={selected === undefined ? undefined : followInPage(href)}
        prefetch={false}
        data-conversation={item.id}
        aria-current={selected ? "true" : undefined}
        className={cn(
          "grid min-w-0 gap-1 px-4 py-3 text-ink no-underline outline-offset-[-2px] hover:bg-surface-subtle hover:text-ink",
          selected && "bg-action-tint hover:bg-action-tint",
        )}
      >
        <span className="flex min-w-0 items-baseline gap-2">
          <span className={cn("min-w-0 flex-1 truncate", item.status === "CLOSED" ? "font-medium" : "font-semibold")}>{name}</span>
          <time dateTime={item.lastMessageAt} className="shrink-0 text-xs text-ink-subtle tabular-nums">
            {listTime(item.lastMessageAt, zone, now)}
          </time>
        </span>
        <span className="truncate text-sm">{item.subject || "(no subject)"}</span>
        {item.preview && <span className="truncate text-sm text-ink-muted">{item.preview}</span>}
        <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {!item.matched && <Badge tone="warning">Unmatched</Badge>}
          {item.status !== "OPEN" && <Badge tone={conversationStatusTone[item.status]}>{conversationStatusLabel[item.status]}</Badge>}
          <Badge tone="outline" className="max-w-40 truncate">
            {where}
          </Badge>
          {first && (
            <span className="min-w-0 truncate text-xs text-ink-muted">
              {first.name}
              {more.length > 0 && ` +${more.length}`}
            </span>
          )}
          <span className="ml-auto shrink-0 text-xs text-ink-subtle">{item.assignee?.name ?? "Unassigned"}</span>
        </span>
      </Link>
    </li>
  );
}

/**
 * The inbox (BR-COM-006, BR-COM-007): conversations the member may see, by view (Mine, Unassigned, Unmatched, All open,
 * Closed), inbox or mailbox and search, next to the chosen conversation. The address holds every choice, so a
 * conversation can be linked to and the back button works. Below 1024 px the list and the conversation take turns.
 */
export function Inbox() {
  const workspaceId = useWorkspaceId();
  const pathname = usePathname();
  const params = useSearchParams();
  const address = useMemo(() => readAddress(new URLSearchParams(params.toString())), [params]);
  const membership = useMembership(workspaceId);
  const permissions = membership.data?.permissions ?? [];
  const allowed = permissions.includes("conversations.read");
  const settings = useWorkspaceSettings(workspaceId);
  const inboxes = useInboxes(workspaceId, allowed);
  const accounts = useChannelAccounts(workspaceId, allowed && permissions.includes("mailbox.connect"));
  const sending = useSendingAccounts(workspaceId, allowed && permissions.includes("conversations.reply"));
  const [writing, setWriting] = useState(false);
  useConversationSignal(workspaceId);
  const view = inboxViews.find((option) => option.id === address.view) ?? inboxViews[0];
  const scope = useMemo(() => scopeOf(address.box), [address.box]);
  const filter = useMemo<ConversationFilter>(() => ({ ...view.filter, ...scope, q: address.q.trim() || undefined }), [view, scope, address.q]);
  const counts = useConversationCounts(workspaceId, scope, allowed);
  const list = useConversationList(workspaceId, filter, allowed);
  const [now] = useState(() => Date.now());
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const zone = settings.data?.timezone;

  // Back from a conversation below 1024 px, the list returns: focus goes to the conversation that was open.
  const shownConversation = useRef(address.conversation);
  useEffect(() => {
    const previous = shownConversation.current;
    shownConversation.current = address.conversation;
    if (address.conversation || !previous) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && active.getClientRects().length > 0) return;
    document.querySelector<HTMLElement>(`[data-conversation="${previous}"]`)?.focus();
  }, [address.conversation]);

  const go = (next: Partial<Address>, mode: "push" | "replace" = "push") => setUrl(`${pathname}${writeAddress({ ...address, ...next })}`, mode);
  const hrefFor = (conversation: string | null) => `${pathname}${writeAddress({ ...address, conversation })}`;

  // Typing replaces the current history entry once it settles; it never adds one per keystroke. Only a search changed
  // elsewhere (back, forward, a link) is copied into the box, so nothing typed meanwhile is overwritten.
  const [search, setSearch] = useState(address.q);
  const applied = useRef(address.q);
  useEffect(() => {
    if (address.q !== applied.current) setSearch(address.q);
    applied.current = address.q;
  }, [address.q]);
  const applySearch = useRef<(q: string) => void>(() => {});
  applySearch.current = (q) => {
    applied.current = q.trim();
    go({ q }, "replace");
  };
  const clearSearch = () => {
    setSearch("");
    applied.current = "";
    go({ q: "" });
  };
  useEffect(() => {
    if (search.trim() === address.q.trim()) return;
    const timer = window.setTimeout(() => applySearch.current(search.trim() ? search : ""), 300);
    return () => window.clearTimeout(timer);
  }, [search, address.q]);

  const me = membership.data?.membershipId;
  const ownMailboxes = (accounts.data ?? []).filter((account) => account.kind === "PERSONAL" && account.owner?.membershipId === me && account.status !== "DISCONNECTED");
  const boxOptions = [
    ...(inboxes.data ?? []).map((inbox) => ({ value: `inbox:${inbox.id}`, label: inbox.name })),
    ...ownMailboxes.map((account) => ({ value: `account:${account.id}`, label: ownMailboxes.length > 1 ? `My mailbox (${account.address})` : "My mailbox" })),
  ];
  const viewOptions = inboxViews.map((option) => {
    const count = option.count && counts.data ? counts.data[option.count] : null;
    return { value: option.id, label: count === null ? option.label : `${option.label} (${count})` };
  });
  const items = list.data?.pages.flatMap((page) => page.data) ?? [];
  const failed = [membership, settings].find((query) => failureScope(query) === "load");
  const empty = emptyView[view.id];

  if (membership.data && !allowed) {
    return (
      <div className="grid min-w-0 gap-4">
        <PageHeader title="Inbox" />
        <p className="m-0 text-sm text-ink-muted">Your role in this workspace can't see conversations. Ask an owner or admin if you need to.</p>
      </div>
    );
  }
  if (failed) {
    return (
      <div className="grid min-w-0 gap-4">
        <PageHeader title="Inbox" />
        <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />
      </div>
    );
  }
  if (!membership.data || !zone) return <InboxSkeleton />;

  return (
    <div className="grid min-w-0 gap-4">
      <PageHeader
        title="Inbox"
        description="Email from your inboxes and your own mailbox, in one place."
        actions={
          sending.data && sending.data.length > 0 ? (
            <Button onClick={() => setWriting(true)}>
              <Plus aria-hidden="true" />
              New email
            </Button>
          ) : undefined
        }
      />
      {writing && sending.data && (
        <NewEmailDialog
          workspaceId={workspaceId}
          accounts={sending.data}
          onClose={() => setWriting(false)}
          onSent={(sent) => {
            setWriting(false);
            setToast("Email queued");
            go({ conversation: sent.conversationId });
          }}
        />
      )}
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(17rem,22rem)_minmax(0,1fr)]">
        <section aria-label="Conversations" className={cn("min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface", address.conversation && "max-lg:hidden")}>
          <div className="grid grid-cols-2 gap-2 border-b border-border-subtle p-3">
            <SelectField id="inbox-view" label="View" hideLabel value={view.id} onValueChange={(next) => go({ view: next as InboxView, conversation: null })} options={viewOptions} />
            <SelectField
              id="inbox-box"
              label="Inbox"
              hideLabel
              value={address.box}
              emptyLabel="All inboxes"
              onValueChange={(next) => go({ box: next, conversation: null })}
              options={boxOptions}
            />
            <SearchInput
              id="inbox-search"
              label="Search conversations"
              placeholder="Search subject or people"
              value={search}
              onValueChange={setSearch}
              className="col-span-2"
            />
          </div>
          {failureScope(list) === "load" ? (
            <div className="p-4">
              <ErrorState message={failureMessage(list.error)} requestId={failureReference(list.error)} onRetry={() => void list.refetch()} />
            </div>
          ) : !list.data ? (
            <div aria-busy="true">
              <LoadingStatus label="Loading conversations" />
              <ListSkeleton />
            </div>
          ) : (
            <>
              {failureScope(list) === "refresh" && (
                <div className="p-3">
                  <RefreshFailure requestId={failureReference(list.error)} onRetry={() => void list.refetch()} />
                </div>
              )}
              {items.length === 0 ? (
                <div className="grid justify-items-center gap-2 px-6 py-10 text-center">
                  <InboxIcon className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
                  <h2 className="m-0 text-base font-semibold text-ink">{address.q.trim() ? "No conversations match" : empty.title}</h2>
                  <p className="m-0 max-w-xs text-sm text-ink-muted">
                    {address.q.trim() ? "Try other words, or search every view with All open." : empty.body}
                  </p>
                  {address.q.trim() && (
                    <Button variant="ghost" size="sm" onClick={clearSearch}>
                      Clear search
                    </Button>
                  )}
                </div>
              ) : (
                <ul className="m-0 grid max-h-[calc(100svh-15rem)] list-none overflow-y-auto p-0 max-lg:max-h-none" aria-label={`${view.label} conversations`}>
                  {items.map((item) => (
                    <ConversationRow key={item.id} item={item} href={hrefFor(item.id)} selected={item.id === address.conversation} zone={zone} now={now} />
                  ))}
                  {list.hasNextPage && (
                    <li className="border-t border-border-subtle p-3">
                      <Button className="w-full" pending={list.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void list.fetchNextPage()}>
                        Show more
                      </Button>
                    </li>
                  )}
                </ul>
              )}
            </>
          )}
        </section>
        {address.conversation ? (
          <ConversationPane
            key={address.conversation}
            workspaceId={workspaceId}
            conversationId={address.conversation}
            zone={zone}
            permissions={permissions}
            backHref={hrefFor(null)}
            onDone={setToast}
          />
        ) : (
          <div className="hidden min-h-64 place-content-center justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center lg:grid">
            <MessagesSquare className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
            <h2 className="m-0 text-base font-semibold text-ink">Choose a conversation</h2>
            <p className="m-0 max-w-xs text-sm text-ink-muted">Its messages, notes and linked records show here.</p>
          </div>
        )}
      </div>
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}
