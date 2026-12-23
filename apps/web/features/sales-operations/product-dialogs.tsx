"use client";
import type { ReactNode, RefObject } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { formatMoney } from "../sales/public";
import { productsApi, type Product } from "./api";
import { productFailure } from "./labels";
import { useProductCommand } from "./queries";

interface Props {
  workspaceId: string;
  product: Product;
  onClose: () => void;
  onDone: (message: string) => void;
  returnFocusTo?: RefObject<HTMLElement | null>;
}

export function ArchiveProductDialog({ workspaceId, product, onClose, onDone, returnFocusTo }: Props) {
  const archive = useProductCommand(workspaceId, () => productsApi.archive(workspaceId, product.id, product.version));
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Archive ${product.name}?`}
      description={`It will be hidden from the product list. The SKU ${product.sku} stays taken. You can restore it later.`}
      confirmLabel="Archive product"
      pendingLabel="Archiving…"
      pending={archive.isPending}
      error={productFailure(archive.error)}
      returnFocusTo={returnFocusTo}
      onConfirm={() => archive.mutate(undefined, { onSuccess: () => onDone("Product archived.") })}
    />
  );
}

export function RestoreProductDialog({ workspaceId, product, onClose, onDone, returnFocusTo }: Props) {
  const restore = useProductCommand(workspaceId, () => productsApi.restore(workspaceId, product.id, product.version));
  const failure = productFailure(restore.error);
  return (
    <Dialog open onOpenChange={(open) => !open && !restore.isPending && onClose()}>
      <DialogContent
        title={`Restore ${product.name}?`}
        description="It will appear in the product list again."
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo?.current) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        {failure && <ErrorState tone={failure.tone} message={failure.message} requestId={failure.requestId} />}
        <DialogFooter>
          <DialogClose asChild>
            <Button disabled={restore.isPending} autoFocus>
              Cancel
            </Button>
          </DialogClose>
          <Button
            variant="primary"
            pending={restore.isPending}
            pendingLabel="Restoring…"
            onClick={() => restore.mutate(undefined, { onSuccess: () => onDone("Product restored.") })}
          >
            Restore product
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Fact({ term, wide, children }: { term: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? "col-span-2" : undefined}>
      <dt className="text-xs text-ink-muted">{term}</dt>
      <dd className="m-0 mt-0.5 text-sm text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** The whole product, for members who may read the catalog but not change it. */
export function ProductDetailsDialog({ product, currency, onClose }: { product: Product; currency: string; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title={product.name}>
        <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-4">
          <Fact term="Price, without tax">
            <span className="tabular-nums">{formatMoney(product.unitPrice, currency)}</span>
          </Fact>
          <Fact term="Unit">{product.unit}</Fact>
          <Fact term="SKU">{product.sku}</Fact>
          {(product.archivedAt || !product.active) && <Fact term="Status">{product.archivedAt ? "Archived" : "Not offered in new quotes"}</Fact>}
          <Fact term="Description" wide>
            {product.description ? <span className="whitespace-pre-line">{product.description}</span> : "No description"}
          </Fact>
        </dl>
        <DialogFooter>
          <DialogClose asChild>
            <Button>Close</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
