"use client";
import { useQuery } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import { Building2, CircleUser, LifeBuoy, Package, ReceiptText, Search, User } from "lucide-react";
import { useRouter } from "next/navigation";
import { Dialog as RadixDialog } from "radix-ui";
import { type KeyboardEvent, useEffect, useState } from "react";
import { ticketStatuses } from "../../components/ticket-status";
import { leaveFor } from "../../components/leave-guard";
import { Button, Icon, Spinner } from "../../components/ui";
import { type Schema, api } from "../../lib/api";
import { sentence } from "../../lib/format";
import type { NavGroup } from "./navigation";
import { type Session, useSession } from "./session";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: readonly NavGroup[];
}

/** Search from anywhere, with the keyboard alone. It offers only what the operator may open. */
export const SearchDialog = ({ open, onOpenChange, groups }: Props) => (
  <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
    <RadixDialog.Portal>
      <RadixDialog.Overlay className="overlay">
        <RadixDialog.Content className="palette" aria-describedby={undefined}>
          <RadixDialog.Title className="sr-only">Search</RadixDialog.Title>
          <Palette groups={groups} close={() => onOpenChange(false)} />
        </RadixDialog.Content>
      </RadixDialog.Overlay>
    </RadixDialog.Portal>
  </RadixDialog.Root>
);

/** Names only what the operator may find. */
export function searchWords(can: Session["can"]): string {
  const found = [can("businesses.view") && "businesses", can("users.view") && "users", can("plans.view") && "plans", can("billing.view") && "invoices", can("support.view") && "tickets"].filter(Boolean);
  return found.length === 1 ? `Search pages and ${found[0]}…` : `Search ${["pages", ...found].join(", ")}…`;
}

interface Entry {
  href: string;
  label: string;
  icon: LucideIcon;
  sub: string;
}
const SHORTEST = 2;

/** Businesses, users, plans, invoices and tickets by name, email, number or ID, once the typing pauses. */
function useRecords(text: string) {
  const { can } = useSession();
  const [settled, setSettled] = useState("");
  const wanted = text.trim();
  useEffect(() => {
    const timer = setTimeout(() => setSettled(wanted), 250);
    return () => clearTimeout(timer);
  }, [wanted]);
  const searchable = wanted.length >= SHORTEST && (can("businesses.view") || can("users.view") || can("plans.view") || can("billing.view") || can("support.view"));
  const query = useQuery({
    queryKey: ["search", settled],
    queryFn: ({ signal }) => api<Schema["OperatorSearchResponse"]>("GET", `search?search=${encodeURIComponent(settled)}`, { signal }),
    enabled: searchable && settled.length >= SHORTEST,
  });
  // An answer to what was typed before is no answer to this.
  const current = searchable && settled === wanted;
  return { found: current ? query.data?.data : undefined, pending: searchable && (!current || query.isPending), failed: current && query.isError && !query.data, retry: query.refetch };
}

function Palette({ groups, close }: { groups: readonly NavGroup[]; close: () => void }) {
  const router = useRouter();
  const { can } = useSession();
  const [text, setText] = useState("");
  const [selected, setSelected] = useState(0);
  const { found, pending, failed, retry } = useRecords(text);
  const pages: Entry[] = [
    ...groups.flatMap((group) => group.items.map(({ href, label, icon }) => ({ href, label, icon, sub: group.label }))),
    { href: "/account", label: "My profile", icon: CircleUser, sub: "Account" },
    { href: "/account/preferences", label: "Account settings", icon: CircleUser, sub: "Account" },
  ];
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const sections = [
    { title: "Pages", entries: pages.filter(({ label, sub }) => words.every((word) => `${label} ${sub}`.toLowerCase().includes(word))) },
    { title: "Businesses", entries: (found?.businesses ?? []).map(({ id, name, ownerEmail, status }): Entry => ({ href: `/businesses/${id}`, label: name, icon: Building2, sub: status === "ACTIVE" ? (ownerEmail ?? "") : status === "SUSPENDED" ? "Suspended" : "Being erased" })) },
    { title: "Users", entries: (found?.users ?? []).map(({ id, name, email }): Entry => ({ href: `/users/${id}`, label: name, icon: User, sub: email })) },
    { title: "Plans", entries: (found?.plans ?? []).map(({ code, name, status }): Entry => ({ href: `/plans/${code}`, label: name, icon: Package, sub: sentence(status) })) },
    { title: "Invoices", entries: (found?.invoices ?? []).map(({ id, number, businessName, status }): Entry => ({ href: `/billing/invoices/${id}`, label: number ?? "Invoice without a number", icon: ReceiptText, sub: `${businessName} · ${sentence(status)}` })) },
    { title: "Tickets", entries: (found?.tickets ?? []).map(({ id, number, subject, businessName, status }): Entry => ({ href: `/support/${id}`, label: `${number} ${subject}`, icon: LifeBuoy, sub: `${businessName} · ${ticketStatuses[status].label}` })) },
  ].filter(({ entries }) => entries.length > 0);
  const results = sections.flatMap(({ entries }) => entries);
  const chosen = Math.min(selected, results.length - 1);
  const go = (href: string) => {
    close();
    leaveFor(href, router.push);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (results.length) setSelected((chosen + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const choice = results[chosen];
      if (choice) go(choice.href);
    }
  };
  return (
    <>
      <div className="palette-input">
        <Icon of={Search} />
        <input
          type="text"
          role="combobox"
          aria-label="Search"
          aria-expanded="true"
          aria-controls="palette-results"
          aria-autocomplete="list"
          aria-activedescendant={results.length ? `palette-${chosen}` : undefined}
          autoComplete="off"
          spellCheck={false}
          maxLength={100}
          placeholder={searchWords(can)}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setSelected(0);
          }}
          onKeyDown={onKeyDown}
        />
        <kbd className="kbd">Esc</kbd>
      </div>
      <div className="palette-results" id="palette-results" role="listbox" aria-label="Results" aria-busy={pending}>
        {sections.map(({ title, entries }) => (
          // biome-ignore lint/a11y/useSemanticElements: a group of options in a list box, not of fields.
          <div key={title} role="group" aria-label={title}>
            <div className="menu-label" aria-hidden="true">
              {title}
            </div>
            {entries.map((entry) => {
              const index = results.indexOf(entry);
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/useFocusableInteractive: the field above holds the focus and handles the keys.
                <div key={entry.href} id={`palette-${index}`} className="palette-item" role="option" aria-selected={index === chosen} onClick={() => go(entry.href)} ref={index === chosen ? intoView : null}>
                  <Icon of={entry.icon} />
                  <span className="truncate">{entry.label}</span>
                  <span className="sub">{entry.sub}</span>
                </div>
              );
            })}
          </div>
        ))}
        {pending && (
          <div className="palette-item muted" role="status">
            <Spinner /> Searching…
          </div>
        )}
        {failed && (
          <div className="palette-item" role="alert">
            <span>The records could not be searched.</span>
            <Button small onClick={() => retry()}>
              Try again
            </Button>
          </div>
        )}
        {results.length === 0 && !pending && !failed && (
          <div className="state" role="status">
            <p>No results for “{text}”.</p>
          </div>
        )}
      </div>
      <div className="palette-foot" aria-hidden="true">
        <span>↑ ↓ to move</span>
        <span>Enter to open</span>
      </div>
    </>
  );
}

const intoView = (option: HTMLElement | null) => option?.scrollIntoView({ block: "nearest" });
