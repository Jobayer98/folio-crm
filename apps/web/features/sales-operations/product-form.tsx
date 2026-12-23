"use client";
import { createProductInput, productDescriptionLimit, productFieldRules, updateProductInput } from "@folio/contracts/sales-operations";
import { type RefObject, useState } from "react";
import { useForm } from "react-hook-form";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { Textarea } from "../../components/ui/textarea";
import { afterGesture } from "../../lib/after-gesture";
import { ApiFailure } from "../tenancy/public";
import { productsApi, type CreateProductBody, type Product, type UpdateProductBody } from "./api";
import { productFailure } from "./labels";
import { useProductCommand } from "./queries";

const fields = ["name", "sku", "unitPrice", "unit", "description"] as const;
type Field = (typeof fields)[number];
type Values = Record<Field, string>;

/** One field's rule from the shared contract, as a react-hook-form validator: true, or the first message. */
const rule = (field: Field) => (value: string) => {
  const result = productFieldRules[field].safeParse(value);
  return result.success || (result.error.issues[0]?.message ?? "Check this field.");
};

/** Create and edit form. Closes only after the server confirms; a refused field shows the reason at the field. */
export function ProductFormDialog({
  workspaceId,
  product,
  currency,
  onClose,
  onSaved,
  returnFocusTo,
}: {
  workspaceId: string;
  /** The product to edit; without one the form creates. */
  product?: Product | undefined;
  currency: string;
  onClose: () => void;
  onSaved: (product: Product) => void;
  returnFocusTo?: RefObject<HTMLElement | null> | undefined;
}) {
  const {
    register,
    handleSubmit,
    setError,
    trigger,
    watch,
    formState: { errors, dirtyFields },
  } = useForm<Values>({
    defaultValues: {
      name: product?.name ?? "",
      sku: product?.sku ?? "",
      unitPrice: product?.unitPrice ?? "",
      unit: product?.unit ?? "",
      description: product?.description ?? "",
    },
  });
  const [offered, setOffered] = useState(product?.active ?? true);
  const offerChanged = offered !== (product?.active ?? true);
  const save = useProductCommand(workspaceId, (command: { create: CreateProductBody } | { id: string; update: UpdateProductBody }) =>
    "create" in command ? productsApi.create(workspaceId, command.create) : productsApi.update(workspaceId, command.id, command.update),
  );
  const pending = save.isPending;
  // Checked when the user leaves it, after the tap or click that moved focus, so a message never moves the control
  // being pressed. Once shown, an error updates as the user types.
  const checked = (field: Field) =>
    register(field, {
      validate: rule(field),
      onBlur: () => afterGesture(() => void trigger(field)),
      onChange: () => {
        if (errors[field]) void trigger(field);
      },
    });
  const submit = handleSubmit((values) => {
    const changed = fields.filter((field) => dirtyFields[field]);
    if (product && changed.length === 0 && !offerChanged) return onClose();
    // The same schemas the server applies, so what is sent is what will be stored. Every field passed its rule already.
    const command = product
      ? { id: product.id, update: updateProductInput.parse({ expectedVersion: product.version, ...Object.fromEntries(changed.map((field) => [field, values[field]])), ...(offerChanged ? { active: offered } : {}) }) as UpdateProductBody }
      : { create: createProductInput.parse({ ...values, active: offered }) as CreateProductBody };
    save.mutate(command, {
      onSuccess: (saved) => {
        onClose();
        onSaved(saved);
      },
      onError: (error) => {
        if (!(error instanceof ApiFailure)) return;
        const refused = fields.filter((field) => error.details[field]);
        for (const field of refused) setError(field, { message: error.details[field] as string });
        // The fields are usable again only after this render.
        if (refused[0]) window.setTimeout(() => document.getElementById(`product-${refused[0]}`)?.focus());
      },
    });
  });
  // A refusal that names a field is told at that field; anything else above the form.
  const refusal = save.error instanceof ApiFailure ? save.error : null;
  const failure = refusal && fields.some((field) => refusal.details[field]) ? null : productFailure(save.error);
  const length = Array.from(watch("description")).length;
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent
        title={product ? "Edit product" : "New product"}
        description="Fields marked * are required."
        unsaved={(Object.keys(dirtyFields).length > 0 || offerChanged) && !pending}
        className="w-[min(36rem,calc(100vw-2rem))] max-md:inset-0 max-md:h-svh max-md:max-h-none max-md:w-full max-md:translate-x-0 max-md:translate-y-0 max-md:content-start max-md:rounded-none"
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo?.current) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        <form noValidate onSubmit={submit} className="grid gap-5" aria-label={product ? "Edit product" : "New product"}>
          {failure && <ErrorState tone={failure.tone} message={failure.message} requestId={failure.requestId} />}
          <fieldset disabled={pending} className="m-0 grid min-w-0 gap-5 border-0 p-0">
            <FormField id="product-name" label="Name" required autoComplete="off" maxLength={400} {...checked("name")} error={errors.name?.message} />
            <FormField
              id="product-sku"
              label="SKU"
              required
              autoComplete="off"
              spellCheck={false}
              maxLength={80}
              hint="Your own code for it, such as CCL-40."
              {...checked("sku")}
              error={errors.sku?.message}
            />
            <div className="grid items-start gap-5 md:grid-cols-2">
              <FormField
                id="product-unitPrice"
                label={currency ? `Price (${currency})` : "Price"}
                required
                inputMode="decimal"
                autoComplete="off"
                maxLength={40}
                hint="For one unit, without tax. Such as 85 or 6.40."
                {...checked("unitPrice")}
                error={errors.unitPrice?.message}
              />
              <FormField id="product-unit" label="Unit" required autoComplete="off" maxLength={40} hint="Such as hour, box or month." {...checked("unit")} error={errors.unit?.message} />
            </div>
            <div className="grid gap-2">
              <label htmlFor="product-description" className="text-meta font-medium text-ink">
                Description
              </label>
              <Textarea
                id="product-description"
                rows={4}
                aria-invalid={Boolean(errors.description)}
                aria-describedby={errors.description ? "product-description-error" : "product-description-hint"}
                {...checked("description")}
              />
              {errors.description ? (
                <span role="alert" id="product-description-error" className="text-sm text-danger">
                  {errors.description.message}
                </span>
              ) : (
                <span id="product-description-hint" className="text-sm text-ink-muted">
                  {length > productDescriptionLimit - 200
                    ? `${length.toLocaleString("en")} of ${productDescriptionLimit.toLocaleString("en")} characters`
                    : "What the customer gets. Line breaks are kept."}
                </span>
              )}
            </div>
            <div className="flex items-start gap-2 text-sm">
              <Checkbox id="product-active" className="mt-0.5" checked={offered} onCheckedChange={(next) => setOffered(next === true)} aria-describedby="product-active-hint" />
              <span className="grid gap-0.5">
                <label htmlFor="product-active">Offer in new quotes</label>
                <span id="product-active-hint" className="text-ink-muted">
                  Quotes that already have it are not changed.
                </span>
              </span>
            </div>
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={pending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={pending} pendingLabel={product ? "Saving…" : "Adding…"}>
              {product ? "Save changes" : "Add product"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
