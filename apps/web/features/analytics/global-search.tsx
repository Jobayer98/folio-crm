"use client";
import { searchLimits, searchText } from "@folio/contracts/analytics";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Building2, Inbox, KanbanSquare, Mails, Search, UsersRound, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Dialog } from "radix-ui";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { TextSkeleton, times, widthAt } from "../../components/shared/skeletons";
import { cn } from "../../lib/cn";
import { failureMessage, failureReference, useSession, useWorkspaceId, type Schema } from "../tenancy/public";
import { searchApi } from "./api";

type Kind = keyof Schema["SearchResults"];
const kinds: ReadonlyArray<{ kind: Kind; label: string; icon: LucideIcon }> = [
  { kind: "companies", label: "Companies", icon: Building2 },
  { kind: "contacts", label: "Contacts", icon: UsersRound },
  { kind: "deals", label: "Deals", icon: KanbanSquare },
  { kind: "leads", label: "Leads", icon: Inbox },
  { kind: "conversations", label: "Conversations", icon: Mails },
];
const pathOf = (kind: Kind, id: string) => (kind === "conversations" ? `inbox?conversation=${id}` : `${kind}/${id}`);
const apple = () => /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * The header's search over leads, contacts, companies, deals and conversations. A button that looks like a search box (an icon below
 * 768 px) opens it, as does Ctrl+K or ⌘K. A modifier is needed because a single-letter shortcut gets in the way of
 * speech input.
 */
export function GlobalSearch() {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const show = () => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(true);
  };
  const shortcut = useRef<(event: globalThis.KeyboardEvent) => void>(() => {});
  shortcut.current = (event) => {
    if (event.key.toLowerCase() !== "k" || event.altKey || event.shiftKey || !(apple() ? event.metaKey : event.ctrlKey)) return;
    event.preventDefault();
    // Another dialog may hold unsaved input; the search does not open over it.
    if (!document.querySelector('[role="dialog"], [role="alertdialog"]')) show();
  };
  useEffect(() => {
    const listen = (event: globalThis.KeyboardEvent) => shortcut.current(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label="Search"
        aria-keyshortcuts={apple() ? "Meta+K" : "Control+K"}
        onClick={show}
        className="flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-control border border-border-subtle bg-surface-subtle px-3 font-sans text-meta text-ink-subtle transition-colors duration-(--motion-fast) ease-standard hover:border-border hover:text-ink motion-reduce:transition-none max-md:size-10 max-md:justify-center max-md:border-transparent max-md:bg-transparent max-md:p-0 max-md:text-ink-muted md:w-40 lg:w-80"
      >
        <Search className="size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-left max-md:hidden">Search records</span>
        <Key className="max-lg:hidden">{apple() ? "⌘K" : "Ctrl K"}</Key>
      </button>
      <Dialog.Portal>
        <Dialog.Overlay className="motion-backdrop fixed inset-0 z-overlay bg-scrim" />
        <Dialog.Content
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (opener.current?.isConnected) opener.current.focus();
          }}
          className="motion-dialog fixed top-[min(12vh,6rem)] left-1/2 z-overlay grid max-h-[min(36rem,calc(100svh-2*min(12vh,6rem)))] w-[min(38rem,calc(100vw-2rem))] -translate-x-1/2 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-surface bg-surface text-sm text-ink shadow-overlay outline-none"
        >
          <Dialog.Title className="sr-only">Search</Dialog.Title>
          <SearchPanel onOpened={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function SearchPanel({ onOpened }: { onOpened: () => void }) {
  const workspaceId = useWorkspaceId();
  const { identity } = useSession();
  const router = useRouter();
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState("");
  const [settled, setSettled] = useState("");
  const [active, setActive] = useState(0);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(typed), 300);
    return () => window.clearTimeout(timer);
  }, [typed]);
  const wanted = searchText(typed);
  const asked = searchText(settled);
  const search = useQuery({
    queryKey: ["identity", identity.id, "workspace", workspaceId, "search", asked],
    queryFn: ({ signal }) => searchApi(workspaceId, asked ?? "", signal),
    placeholderData: keepPreviousData,
    enabled: asked !== null,
  });
  // Results of an earlier text stay readable while the next ones load, but cannot be opened with Enter.
  const current = wanted !== null && wanted === asked && !search.isPlaceholderData;
  const results = wanted !== null ? search.data : undefined;
  const groups = kinds.map((group) => ({ ...group, hits: results?.[group.kind] ?? [] })).filter((group) => group.hits.length > 0);
  const hits = groups.flatMap((group) => group.hits.map((hit) => ({ ...hit, href: `/w/${workspaceId}/${pathOf(group.kind, hit.id)}` })));
  const failed = wanted !== null && search.isError;
  const place = Math.min(active, Math.max(0, hits.length - 1));
  // Matches are marked for the text they were found with.
  const marked = search.isPlaceholderData ? null : asked;

  const move = (next: number) => {
    if (!hits.length) return;
    const index = (next + hits.length) % hits.length;
    setActive(index);
    list.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    // While an input method is composing, its keys choose characters.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") move(place + 1);
    else if (event.key === "ArrowUp") move(place - 1);
    else if (event.key === "Enter") {
      const hit = hits[place];
      if (current && !failed && hit) {
        onOpened();
        router.push(hit.href);
      }
    } else return;
    event.preventDefault();
  };

  let index = -1;
  return (
    <>
      <div className="flex items-center gap-3 border-b border-border-subtle px-4">
        <Search className="size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
        <input
          role="combobox"
          aria-label="Search leads, contacts, companies, deals and conversations"
          aria-expanded={hits.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={hits.length ? `${listId}-${place}` : undefined}
          autoComplete="off"
          spellCheck={false}
          maxLength={searchLimits.maxLength}
          placeholder="Search records"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKey}
          className="h-12 min-w-0 flex-1 border-0 bg-transparent p-0 font-sans text-base text-ink outline-none placeholder:text-ink-subtle"
        />
        <Dialog.Close
          aria-label="Close search"
          className="cursor-pointer rounded-inline border-0 bg-transparent p-1 font-sans hover:bg-surface-muted max-md:min-h-10 max-md:px-2"
        >
          <Key className="max-md:hidden">Esc</Key>
          <span className="text-meta text-ink-muted md:hidden">Close</span>
        </Dialog.Close>
      </div>
      <div ref={list} className="min-h-0 overflow-y-auto overscroll-contain p-2" aria-busy={(wanted !== null && !current && !failed) || undefined}>
        {failed ? (
          <div className="p-2">
            <ErrorState message={failureMessage(search.error)} requestId={failureReference(search.error)} onRetry={() => void search.refetch()} />
          </div>
        ) : wanted === null ? (
          <p className="m-0 p-2 text-ink-muted">
            {typed.trim() ? `Type at least ${searchLimits.minLength} characters.` : "Find a record by its name, title, email or domain."}
          </p>
        ) : hits.length === 0 && !current ? (
          <>
            <LoadingStatus label="Searching" />
            <div aria-hidden="true" className="grid gap-1">
              {times(4).map((row) => (
                <div key={row} className="flex min-h-10 items-center gap-3 px-2">
                  <Search className="size-4 shrink-0 text-border" />
                  <TextSkeleton className={widthAt(row)} />
                </div>
              ))}
            </div>
          </>
        ) : hits.length === 0 ? (
          <p className="m-0 p-2 text-ink-muted [overflow-wrap:anywhere]">No records match “{asked}”.</p>
        ) : null}
        <div id={listId} role="listbox" aria-label="Results" className={cn(!current && "opacity-60", failed && "hidden")}>
          {groups.map(({ kind, label, icon: Icon, hits: found }) => (
            // biome-ignore lint/a11y/useSemanticElements: a fieldset is not allowed inside a listbox
            <div key={kind} role="group" aria-labelledby={`${listId}-${kind}`}>
              <p id={`${listId}-${kind}`} className="m-0 px-2 pt-2 pb-1 text-xs text-ink-subtle">
                {label}
              </p>
              {found.map((hit) => {
                index += 1;
                const mine = index;
                return (
                  <Link
                    key={hit.id}
                    id={`${listId}-${mine}`}
                    data-index={mine}
                    role="option"
                    aria-selected={mine === place}
                    tabIndex={-1}
                    prefetch={false}
                    href={`/w/${workspaceId}/${pathOf(kind, hit.id)}`}
                    onClick={(event) => {
                      if (!event.metaKey && !event.ctrlKey && !event.shiftKey) onOpened();
                    }}
                    onMouseMove={() => setActive(mine)}
                    className={cn(
                      "flex min-h-10 items-center gap-3 rounded-item px-2 py-2 text-ink no-underline hover:text-ink",
                      mine === place && "bg-surface-muted",
                    )}
                  >
                    <Icon className="size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      <Marked text={hit.title} match={marked} />
                      {hit.detail && (
                        <span className="text-ink-subtle">
                          {" "}
                          <Marked text={hit.detail} match={marked} />
                        </span>
                      )}
                    </span>
                  </Link>
                );
              })}
            </div>
          ))}
        </div>
        <p role="status" className="sr-only">
          {current && results ? (hits.length ? `${hits.length} ${hits.length === 1 ? "result" : "results"} shown.` : "No results.") : ""}
        </p>
      </div>
      <p className="m-0 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border-subtle px-4 py-2 text-xs text-ink-subtle">
        <span className="max-md:hidden">
          <Key>↑</Key> <Key>↓</Key> to move
        </span>
        <span className="max-md:hidden">
          <Key>↵</Key> to open
        </span>
        <span>Only active records you can see are listed, 10 of each kind at most.</span>
      </p>
    </>
  );
}

/** The part of a result that matches, emphasised. */
function Marked({ text, match }: { text: string; match: string | null }) {
  const found = match ? new RegExp(match.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&"), "i").exec(text) : null;
  if (!found) return <>{text}</>;
  return (
    <>
      {text.slice(0, found.index)}
      <strong className="font-semibold">{found[0]}</strong>
      {text.slice(found.index + found[0].length)}
    </>
  );
}

function Key({ children, className }: { children: string; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-grid h-5 min-w-5 place-items-center rounded-inline border border-border-subtle bg-surface px-1 font-sans text-xs text-ink-subtle",
        className,
      )}
    >
      {children}
    </kbd>
  );
}
