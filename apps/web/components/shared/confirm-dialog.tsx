"use client";
import type { ReactNode, RefObject } from "react";
import { Button } from "../ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../ui/dialog";
import { ErrorState } from "./error-state";

/**
 * Confirmation for destructive actions (ui-ux §9, Tenancy §J): names the effect, keeps Cancel as the safe default
 * focus, shows the server's error in place, and closes only after the server confirms.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  pendingLabel,
  pending,
  error,
  onConfirm,
  returnFocusTo,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  pendingLabel: string;
  pending: boolean;
  error?: { message: string; requestId?: string | undefined } | null;
  onConfirm: () => void;
  /** Where focus goes on close when the opener no longer exists, such as a menu item (ui-ux §9). */
  returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent
        title={title}
        description={description}
        role="alertdialog"
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo?.current) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        {error && <ErrorState message={error.message} requestId={error.requestId} />}
        <DialogFooter>
          <DialogClose asChild>
            <Button disabled={pending} autoFocus>
              Cancel
            </Button>
          </DialogClose>
          <Button variant="danger" disabled={pending} onClick={onConfirm}>
            {pending ? pendingLabel : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
