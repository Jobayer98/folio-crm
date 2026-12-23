"use client";
import { quoteFieldRules } from "@folio/contracts/sales-operations";
import { type RefObject, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { RadioGroupField } from "../../components/shared/radio-group-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { Textarea } from "../../components/ui/textarea";
import { afterGesture } from "../../lib/after-gesture";
import { formatMoney } from "../sales/public";
import { quotesApi, type Product, type Quote, type QuoteLine, type QuoteLineBody } from "./api";
import { useOfferedProducts, useQuoteCommand } from "./queries";
import { plainNumber, quoteFailure } from "./quote-labels";

const fields = ["name", "quantity", "unit", "unitPrice", "discountPercent", "description"] as const;
type Field = (typeof fields)[number];
type Values = Record<Field, string>;
const rules = {
  name: quoteFieldRules.lineName,
  quantity: quoteFieldRules.quantity,
  unit: quoteFieldRules.lineUnit,
  unitPrice: quoteFieldRules.unitPrice,
  discountPercent: quoteFieldRules.discountPercent,
  description: quoteFieldRules.lineDescription,
};
/** An empty discount is none. */
const read = (field: Field, value: string) => rules[field].safeParse(field === "discountPercent" && !value.trim() ? "0" : value);
const rule = (field: Field) => (value: string) => {
  const result = read(field, value);
  return result.success || (result.error.issues[0]?.message ?? "Check this field.");
};
const keep = ({ id }: QuoteLine): QuoteLineBody => ({ id });

/** Adds a line, from the catalog or typed by hand, or changes one. The totals come back from the server. */
export function QuoteLineDialog({
  workspaceId,
  quote,
  line,
  currency,
  onClose,
  onSaved,
  returnFocusTo,
}: {
  workspaceId: string;
  /** The quote as it was when the dialog opened, so a change by someone else is noticed and not overwritten. */
  quote: Quote;
  line?: QuoteLine | undefined;
  currency: string;
  onClose: () => void;
  onSaved: (message: string) => void;
  returnFocusTo?: RefObject<HTMLElement | null> | undefined;
}) {
  const [source, setSource] = useState<"catalog" | "typed">("catalog");
  const [product, setProduct] = useState<Product | null>(null);
  const [productError, setProductError] = useState<string>();
  const [typing, setTyping] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(typing), 250);
    return () => window.clearTimeout(timer);
  }, [typing]);
  const catalog = useOfferedProducts(workspaceId, query, !line && source === "catalog");
  const {
    register,
    handleSubmit,
    reset,
    getValues,
    trigger,
    formState: { errors, dirtyFields },
  } = useForm<Values>({
    defaultValues: {
      name: line?.name ?? "",
      quantity: line ? plainNumber(line.quantity) : "1",
      unit: line?.unit ?? "",
      unitPrice: line?.unitPrice ?? "",
      discountPercent: line ? plainNumber(line.discountPercent) : "0",
      description: line?.description ?? "",
    },
  });
  const save = useQuoteCommand(workspaceId, (lines: QuoteLineBody[]) => quotesApi.setLines(workspaceId, quote, lines));
  const pending = save.isPending;
  const failure = quoteFailure(save.error);
  const checked = (field: Field) =>
    register(field, {
      validate: rule(field),
      onBlur: () => afterGesture(() => void trigger(field)),
      onChange: () => {
        if (errors[field]) void trigger(field);
      },
    });
  const choose = (id: string) => {
    const next = catalog.data?.find((one) => one.id === id);
    if (!next) return;
    setProduct(next);
    setProductError(undefined);
    // The copy starts from the product; what was typed for this quote stays.
    const { quantity, discountPercent } = getValues();
    reset({ name: next.name, unit: next.unit, unitPrice: next.unitPrice, description: next.description ?? "", quantity, discountPercent });
  };
  const change = (next: "catalog" | "typed") => {
    setSource(next);
    setProduct(null);
    setProductError(undefined);
    const { quantity, discountPercent } = getValues();
    reset({ name: "", unit: "", unitPrice: "", description: "", quantity, discountPercent });
  };
  // Until a product is chosen there is nothing to copy, so only the picker shows.
  const ready = Boolean(line) || source === "typed" || product !== null;
  const submit = handleSubmit((values) => {
    const entries = Object.fromEntries(fields.map((field) => [field, read(field, values[field]).data]));
    const lines = line
      ? quote.lines.map((one) => (one.id === line.id ? { id: one.id, ...entries } : keep(one)))
      : [...quote.lines.map(keep), { ...(product ? { productId: product.id } : {}), ...entries }];
    save.mutate(lines, {
      onSuccess: () => {
        onClose();
        onSaved(line ? "Line saved." : "Line added.");
      },
    });
  });
  const title = line ? "Edit line" : "Add a line";
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent
        title={title}
        description="Fields marked * are required."
        unsaved={(Object.keys(dirtyFields).length > 0 || product !== null) && !pending}
        className="w-[min(36rem,calc(100vw-2rem))] max-md:inset-0 max-md:h-svh max-md:max-h-none max-md:w-full max-md:translate-x-0 max-md:translate-y-0 max-md:content-start max-md:rounded-none"
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo?.current?.isConnected) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        <form
          noValidate
          onSubmit={(event) => {
            if (ready) return submit(event);
            event.preventDefault();
            setProductError("Choose a product.");
            document.getElementById("line-product")?.focus();
          }}
          className="grid gap-5"
          aria-label={title}
        >
          {failure && <ErrorState tone={failure.tone} message={failure.message} requestId={failure.requestId} />}
          <fieldset disabled={pending} className="m-0 grid min-w-0 gap-5 border-0 p-0">
            {!line && (
              <RadioGroupField
                name="line-source"
                legend="What do you want to add?"
                value={source}
                onChange={change}
                disabled={pending}
                listClassName="md:grid-cols-2"
                options={[
                  { value: "catalog", label: "A product", description: "Copied from your products" },
                  { value: "typed", label: "Something else", description: "Typed for this quote only" },
                ]}
              />
            )}
            {!line && source === "catalog" && (
              <>
                <ComboboxField
                  id="line-product"
                  label="Product"
                  required
                  value={product?.id ?? ""}
                  selectedLabel={product?.name}
                  onChange={choose}
                  options={(catalog.data ?? []).map((one) => ({ value: one.id, label: one.name, detail: `${one.sku} · ${formatMoney(one.unitPrice, currency)} per ${one.unit}` }))}
                  placeholder="Choose a product"
                  searchPlaceholder="Search name or SKU"
                  emptyText={query ? "No offered product matches." : "No products are offered in new quotes yet."}
                  onQueryChange={setTyping}
                  loading={catalog.isPending || typing !== query}
                  disabled={pending}
                  error={productError}
                />
                {catalog.isError && !catalog.data && <ErrorState message="The products could not be loaded." onRetry={() => void catalog.refetch()} />}
              </>
            )}
            {ready && (
              <>
                <FormField id="line-name" label="Name on the quote" required autoComplete="off" maxLength={400} {...checked("name")} error={errors.name?.message} />
                <div className="grid items-start gap-5 md:grid-cols-2">
                  <FormField id="line-quantity" label="Quantity" required inputMode="decimal" autoComplete="off" maxLength={40} {...checked("quantity")} error={errors.quantity?.message} />
                  <FormField id="line-unit" label="Unit" autoComplete="off" maxLength={40} hint="Such as hour, box or month." {...checked("unit")} error={errors.unit?.message} />
                  <FormField
                    id="line-unitPrice"
                    label={currency ? `Unit price (${currency})` : "Unit price"}
                    required
                    inputMode="decimal"
                    autoComplete="off"
                    maxLength={40}
                    hint="Without tax."
                    {...checked("unitPrice")}
                    error={errors.unitPrice?.message}
                  />
                  <FormField
                    id="line-discountPercent"
                    label="Discount (%)"
                    inputMode="decimal"
                    autoComplete="off"
                    maxLength={10}
                    hint="0 to 100."
                    {...checked("discountPercent")}
                    error={errors.discountPercent?.message}
                  />
                </div>
                <div className="grid gap-2">
                  <label htmlFor="line-description" className="text-meta font-medium text-ink">
                    Description
                  </label>
                  <Textarea
                    id="line-description"
                    rows={3}
                    aria-invalid={Boolean(errors.description)}
                    aria-describedby={errors.description ? "line-description-error" : undefined}
                    {...checked("description")}
                  />
                  {errors.description && (
                    <span role="alert" id="line-description-error" className="text-sm text-danger">
                      {errors.description.message}
                    </span>
                  )}
                </div>
              </>
            )}
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={pending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={pending} pendingLabel={line ? "Saving…" : "Adding…"}>
              {line ? "Save line" : "Add line"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
