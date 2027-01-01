"use client";
import { Activity, CircleHelp, LifeBuoy, ListChecks, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useCallback, useState } from "react";
import { Toast } from "../../components/shared/toast";
import { Button } from "../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { usePlatform } from "../../lib/platform-context";
import { useMembership, useWorkspaceId } from "../tenancy/public";
import { RequestDialog } from "./request-dialog";

/** Help from every page: a member writes to Folio's support without leaving what they were doing. */
export function HelpMenu() {
  const workspaceId = useWorkspaceId();
  const { statusPageUrl } = usePlatform();
  const decides = useMembership(workspaceId).data?.permissions.includes("support.access.decide");
  const [writing, setWriting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Help">
            <CircleHelp aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setWriting(true)}>
            <LifeBuoy aria-hidden="true" />
            Contact support
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={`/w/${workspaceId}/support`}>
              <ListChecks aria-hidden="true" />
              Your requests
            </Link>
          </DropdownMenuItem>
          {statusPageUrl && (
            <DropdownMenuItem asChild>
              <a href={statusPageUrl} target="_blank" rel="noreferrer">
                <Activity aria-hidden="true" />
                System status
                <span className="sr-only">(opens a new tab)</span>
              </a>
            </DropdownMenuItem>
          )}
          {decides && (
            <DropdownMenuItem asChild>
              <Link href={`/w/${workspaceId}/settings/support-access`}>
                <ShieldCheck aria-hidden="true" />
                Support access
              </Link>
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {writing && <RequestDialog onClose={() => setWriting(false)} onSent={({ number }) => setToast(`Sent as ${number}. Find it under Help, Your requests.`)} />}
      <Toast message={toast} onDismiss={dismiss} />
    </>
  );
}
