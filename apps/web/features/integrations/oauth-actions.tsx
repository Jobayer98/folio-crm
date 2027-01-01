"use client";
import { CircleAlert, X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { Button } from "../../components/ui/button";
import { ApiFailure, failureMessage, useWorkspaceId } from "../tenancy/public";
import { integrationsApi, type ConnectionDetail } from "./api";
import { useIntegrationsCommand } from "./queries";

/** What each code the provider's return can carry means, in plain words. An unknown code is not shown. */
const returnErrors: Record<string, string> = {
  OAUTH_STATE_INVALID: "That connection attempt expired or was started in another sign-in. Start again from here.",
  OAUTH_DENIED: "Access was not granted at the provider, so nothing was connected.",
  EXTERNAL_ACCOUNT_IN_USE: "That account is already connected, here or in another workspace. Disconnect it there first.",
  ACCOUNT_MISMATCH: "A different account was approved. Reauthorize with the account this connection uses.",
  PROVIDER_UNAVAILABLE: "The provider could not be reached. Nothing was connected; try again in a few minutes.",
};

/**
 * Starting a provider's consent: asks Folio for a single-use address, then sends the whole page there. The provider
 * brings the member back to the connection, or to this list with an error code.
 */
export function useStartConnect() {
  const workspaceId = useWorkspaceId();
  return useIntegrationsCommand(workspaceId, async (start: () => Promise<{ authorizationUrl: string }>) => {
    const { authorizationUrl } = await start();
    window.location.assign(authorizationUrl);
    // The page is leaving; keep the button pending until it does.
    await new Promise(() => {});
  });
}

/** The provider's return, when it carried an error: shown once, and dismissing it clears it from the address. */
export function ReturnBanner({ onDismiss }: { onDismiss?: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const [code, setCode] = useState<string | null>(null);
  useEffect(() => {
    setCode(new URLSearchParams(window.location.search).get("error"));
  }, []);
  const text = code ? returnErrors[code] : undefined;
  if (!text) return null;
  return (
    <div role="alert" className="flex items-start gap-3 rounded-surface border border-danger/30 bg-danger-tint px-4 py-3 text-sm">
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" />
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="font-medium text-ink">Not connected</span>
        <span className="text-ink-muted">{text}</span>
      </div>
      <Button
        size="sm"
        variant="ghost"
        aria-label="Dismiss"
        onClick={() => {
          setCode(null);
          onDismiss?.();
          // Where the page keeps its tab in the address, it stays on it.
          const rest = new URLSearchParams(window.location.search);
          rest.delete("error");
          router.replace(rest.size > 0 ? `${pathname}?${rest}` : pathname);
        }}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}

/** Names the effect before it happens: intake stops at once, access is revoked, and records stay. */
export function DisconnectDialog({
  connection,
  open,
  onOpenChange,
  onDone,
}: {
  connection: ConnectionDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  const disconnect = useIntegrationsCommand(workspaceId, () =>
    integrationsApi.disconnect(workspaceId, connection.id, { expectedVersion: connection.version }),
  );
  const oauth = connection.authKind === "OAUTH2";
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) disconnect.reset();
      }}
      title={`Disconnect ${connection.displayName}?`}
      description={
        oauth
          ? "Nothing more is received from this account, and Folio's access at the provider is revoked. Leads it already created stay. To use it again, connect it anew."
          : "Deliveries to this webhook's address are refused from now on and its signing secrets are deleted. Leads it already created stay."
      }
      confirmLabel="Disconnect"
      pendingLabel="Disconnecting…"
      pending={disconnect.isPending}
      error={
        disconnect.error
          ? { message: failureMessage(disconnect.error), requestId: disconnect.error instanceof ApiFailure ? disconnect.error.requestId : undefined }
          : null
      }
      onConfirm={() =>
        disconnect.mutate(undefined, {
          onSuccess: () => {
            onDone(`${connection.displayName} was disconnected`);
            onOpenChange(false);
          },
        })
      }
    />
  );
}
