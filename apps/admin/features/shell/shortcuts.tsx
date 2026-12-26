"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { leaveFor } from "../../components/leave-guard";
import { Dialog } from "../../components/overlays";
import type { NavGroup } from "./navigation";

interface Actions {
  groups: readonly NavGroup[];
  onSearch: () => void;
  onToggleSidebar: () => void;
  onHelp: () => void;
}
const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
const FOLLOW_MS = 1500;

/** Keys that work on every page, except while typing or while a dialog or menu is open. */
export function useShortcuts(actions: Actions) {
  const router = useRouter();
  const current = useRef(actions);
  useEffect(() => {
    current.current = actions;
  });
  useEffect(() => {
    let goUntil = 0;
    const onKey = (event: KeyboardEvent) => {
      const { groups, onSearch, onToggleSidebar, onHelp } = current.current;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && key === "k") {
        event.preventDefault();
        onSearch();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey || typing(event.target)) return;
      if (event.timeStamp < goUntil) {
        goUntil = 0;
        const page = groups.flatMap((group) => group.items).find((item) => item.key === key);
        if (page) {
          event.preventDefault();
          leaveFor(page.href, router.push);
        }
        return;
      }
      if (key === "g") goUntil = event.timeStamp + FOLLOW_MS;
      const action = { "/": onSearch, "[": onToggleSidebar, "?": onHelp }[key];
      if (action) {
        event.preventDefault();
        action();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [router]);
}

export function ShortcutsDialog({ open, onOpenChange, groups }: { open: boolean; onOpenChange: (open: boolean) => void; groups: readonly NavGroup[] }) {
  const pages = groups.flatMap((group) => group.items).filter((item) => item.key);
  const rows = [
    ["Search", "Ctrl K"],
    ["Search, with one key", "/"],
    ["Collapse or expand the sidebar", "["],
    ...pages.map((item) => [`Go to ${item.label}`, `G then ${item.key?.toUpperCase()}`]),
    ["This list", "?"],
    ["Close a dialog or menu", "Esc"],
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Keyboard shortcuts">
      <div className="modal-body">
        <ul className="stack-sm">
          {rows.map(([what, keys]) => (
            <li key={what} className="row between small">
              <span>{what}</span>
              <kbd className="kbd">{keys}</kbd>
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  );
}
