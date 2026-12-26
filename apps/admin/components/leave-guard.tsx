"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "./overlays";

type Go = () => void;
/** Set while a page holds input that nobody saved. */
let hold: ((go: Go) => void) | undefined;

/** Opens a page of the console from code, such as the search, unless the page before wants to ask first. */
export function leaveFor(href: string, push: (href: string) => void): void {
  if (hold) hold(() => push(href));
  else push(href);
}

/** The part of the browser's Navigation API that stops Back and Forward; TypeScript does not know it yet. */
interface Traversal extends Event {
  navigationType: string;
  destination: { key: string };
}
interface Navigation extends EventTarget {
  traverseTo: (key: string) => unknown;
}

/**
 * Asks before input that is not saved gets lost: on links, the search, the shortcuts, Back and Forward, and when the
 * tab closes. A browser without the Navigation API does not ask on Back and Forward.
 */
export function useLeaveGuard(dirty: boolean) {
  const router = useRouter();
  const [leaving, setLeaving] = useState<{ go: Go }>();
  useEffect(() => {
    if (!dirty) return;
    let released = false;
    const ask = (go: Go) =>
      setLeaving({
        go: () => {
          released = true;
          go();
        },
      });
    hold = ask;
    const onUnload = (event: BeforeUnloadEvent) => {
      if (!released) event.preventDefault();
    };
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target === "_blank" || link.origin !== window.location.origin) return;
      event.preventDefault();
      event.stopPropagation();
      ask(() => router.push(link.pathname + link.search));
    };
    const navigation = (window as Window & { navigation?: Navigation }).navigation;
    const onNavigate = (event: Event) => {
      const { navigationType, destination, cancelable } = event as Traversal;
      if (released || navigationType !== "traverse" || !cancelable) return;
      event.preventDefault();
      ask(() => navigation?.traverseTo(destination.key));
    };
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onClick, true);
    navigation?.addEventListener("navigate", onNavigate);
    return () => {
      hold = undefined;
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("click", onClick, true);
      navigation?.removeEventListener("navigate", onNavigate);
    };
  }, [dirty, router]);
  return (
    leaving && (
      <ConfirmDialog
        open
        onOpenChange={() => setLeaving(undefined)}
        title="Leave without saving?"
        confirmLabel="Leave"
        danger
        impact={["What you changed here since the last save is lost."]}
        onConfirm={async () => leaving.go()}
      />
    )
  );
}
