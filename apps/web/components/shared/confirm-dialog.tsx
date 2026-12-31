"use client";
import type { ReactNode, RefObject } from "react";
import { Button } from "../ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../ui/dialog";
import { ErrorState } from "./error-state";

/**
 * Confirmation for destructive actions: names the effect, keeps Cancel as the safe default focus, shows the server's
 * error in place, and closes only after the server confirms.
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
  tone = "danger",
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
  /** Where focus goes on close when the opener no longer exists, such as a menu item. */
  returnFocusTo?: RefObject<HTMLElement | null>;
  /** `primary` for a step that gives something and takes nothing away. */
  tone?: "danger" | "primary";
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
          <Button variant={tone} pending={pending} pendingLabel={pendingLabel} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
