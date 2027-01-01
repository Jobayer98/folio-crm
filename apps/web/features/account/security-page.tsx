"use client";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { SignOutButton } from "../tenancy/public";
import { PlainPage } from "./plain-page";
import { AccountSecurity } from "./security";

/** Your account's security without a workspace, for someone who has to set it up before any workspace opens. */
export function AccountSecurityPage() {
  return (
    <PlainPage
      back={
        <Link href="/workspaces" className="inline-flex min-h-10 min-w-0 items-center gap-2 text-ink-muted no-underline hover:text-ink">
          <ArrowLeft className="size-4 shrink-0" aria-hidden="true" />
          Your workspaces
        </Link>
      }
      actions={<SignOutButton />}
    >
      <AccountSecurity />
    </PlainPage>
  );
}
