"use client";
import { ChevronRight, LogOut, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import { authReference } from "../auth/public";
import { useSession } from "./session";

// What the pages about a closed workspace have in common: where else to go, and signing out.

export function Choice({ href, icon: Icon, title, text }: { href: string; icon: LucideIcon; title: string; text: string }) {
  const look = "group flex min-h-14 w-full items-center gap-3 border-b border-border-subtle py-3 text-ink no-underline hover:text-ink";
  const inner = (
    <>
      <Icon className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
      <span className="grid min-w-0 flex-1">
        <span className="font-medium [overflow-wrap:anywhere] group-hover:text-action">{title}</span>
        <span className="text-sm text-ink-muted [overflow-wrap:anywhere]">{text}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
    </>
  );
  return (
    <li className="grid min-w-0">
      {href.startsWith("mailto:") ? (
        <a href={href} className={look}>
          {inner}
        </a>
      ) : (
        <Link href={href} className={look}>
          {inner}
        </Link>
      )}
    </li>
  );
}

export function SignOutButton() {
  const { signOut } = useSession();
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const leave = () => {
    setFailure(null);
    signOut().catch((cause: unknown) => setFailure({ cause }));
  };
  if (failure) return <ErrorState message="Could not sign out. Try again." requestId={authReference(failure.cause)} onRetry={leave} />;
  return (
    <Button variant="ghost" size="sm" className="shrink-0" onClick={leave}>
      <LogOut aria-hidden="true" />
      Sign out
    </Button>
  );
}
