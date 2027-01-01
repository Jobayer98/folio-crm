"use client";
import { Checkbox } from "../../components/ui/checkbox";
import { formatPhone } from "@folio/contracts/customers";
import { convertLeadInput, leadName } from "@folio/contracts/leads";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { RadioGroupField } from "../../components/shared/radio-group-field";
import { SelectField } from "../../components/shared/select-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { Skeleton } from "../../components/ui/skeleton";
import { CompanyHints, CompanyPicker, ContactPicker, companyHintInput } from "../customers/public";
import { usePipelines } from "../sales/public";
import { ApiFailure, failureMessage, failureReference, failureScope, useWorkspaceSettings } from "../tenancy/public";
import { leadsApi, type ConvertLeadBody, type Lead, type LeadConversion } from "./api";

type ContactMode = "create" | "reuse";
type CompanyMode = "none" | "create" | "reuse";
type Errors = Record<string, string>;

/** Server refusals that end the conversion: the dialog closes and the page explains ("dialog closes"). */
const closing: Record<string, string> = {
  LEAD_FINAL: "This lead was already converted or disqualified, so it was not converted again.",
  LEAD_ARCHIVED: "This lead was archived, so it was not converted. Restore it to convert it.",
  LEAD_NOT_QUALIFIED: "This lead is no longer qualified, so it was not converted. Mark it as qualified first.",
  NOT_FOUND: "This lead is no longer available to you, so it was not converted.",
};
/** Refusals shown on a field, in words the user can act on. */
const fieldMessages: Record<string, [string, string]> = {
  EMAIL_IN_USE: [
    "contact.fields.email",
    "An active contact already uses this email address. Choose “Use an existing contact” if you can find it, or ask an Owner or Admin.",
  ],
  CONTACT_ARCHIVED: ["contact.id", "This contact is archived. Restore it or choose another one."],
  COMPANY_ARCHIVED: ["company.id", "This company is archived. Restore it or choose another one."],
  STAGE_NOT_OPEN: ["deal.stageId", "Deals start in an Open stage. Choose another stage."],
  STAGE_ARCHIVED: ["deal.stageId", "This stage or its pipeline was archived meanwhile. Choose another stage."],
  STAGE_NOT_IN_PIPELINE: ["deal.stageId", "This stage is not in the chosen pipeline. Choose the stage again."],
};
const newKey = () => crypto.randomUUID();

/**
 * Convert a Qualified lead: a contact (new, pre-filled from the lead, or an existing one), a company (none, new with
 * the lead's company name, or an existing one) and optionally a deal in an Open stage. The new records belong to the
 * lead's owner. Never optimistic: the dialog stays open until the server answers. One Idempotency-Key per opening, so a
 * repeat after a lost response returns the stored result instead of converting twice.
 */
export function ConvertLeadDialog({
  workspaceId,
  lead,
  open,
  onClose,
  onDone,
  onRefused,
}: {
  workspaceId: string;
  lead: Lead;
  open: boolean;
  onClose: () => void;
  onDone: (result: LeadConversion) => void;
  onRefused: (message: string) => void;
}) {
  const client = useQueryClient();
  const settings = useWorkspaceSettings(workspaceId);
  const pipelines = usePipelines(workspaceId);
  const startable = useMemo(
    () => (pipelines.data ?? []).filter((p) => p.stages.some((s) => s.category === "OPEN" && s.archivedAt === null)),
    [pipelines.data],
  );
  const key = useRef(newKey());
  const [contactMode, setContactMode] = useState<ContactMode>("create");
  const [person, setPerson] = useState({ firstName: "", lastName: "", email: "", phone: "" });
  const [contact, setContact] = useState({ id: "", name: "" });
  const [companyMode, setCompanyMode] = useState<CompanyMode>("none");
  const [companyName, setCompanyName] = useState("");
  const [company, setCompany] = useState({ id: "", name: "" });
  const [withDeal, setWithDeal] = useState(false);
  const [deal, setDeal] = useState({ title: "", amount: "", pipelineId: "", stageId: "" });
  const [errors, setErrors] = useState<Errors>({});

  const save = useMutation({
    mutationFn: (body: ConvertLeadBody) => leadsApi.convert(workspaceId, lead.id, body, key.current),
    // Conversion touches leads, contacts, companies and deals: every list and record may have changed. Not awaited, so
    // the outcome reaches the dialog without waiting for the refetches.
    onSettled: () => {
      void client.invalidateQueries();
    },
  });
  const { reset } = save;

  // Only opening starts clean. The lead refetched while the dialog is open (after any answer) must not reset the form
  // or the request in flight, or the answer would be lost.
  const opened = useRef(false);
  useEffect(() => {
    if (!open) {
      opened.current = false;
      return;
    }
    if (opened.current) return;
    opened.current = true;
    key.current = newKey();
    setContactMode("create");
    setPerson({
      firstName: lead.firstName ?? "",
      lastName: lead.lastName ?? "",
      email: lead.email ?? "",
      phone: lead.phone ? formatPhone(lead.phone) : "",
    });
    setContact({ id: "", name: "" });
    setCompanyMode(lead.companyName ? "create" : "none");
    setCompanyName(lead.companyName ?? "");
    setCompany({ id: "", name: "" });
    setWithDeal(false);
    setDeal({ title: "", amount: "", pipelineId: "", stageId: "" });
    setErrors({});
    reset();
  }, [open, lead, reset]);

  // The first startable pipeline and its first Open stage, once pipelines are known.
  const pipeline = startable.find((p) => p.id === deal.pipelineId) ?? startable[0];
  const stages = (pipeline?.stages ?? []).filter((s) => s.category === "OPEN" && s.archivedAt === null);
  const stageId = stages.some((s) => s.id === deal.stageId) ? deal.stageId : (stages[0]?.id ?? "");

  const body = (): ConvertLeadBody => ({
    contact:
      contactMode === "create"
        ? {
            mode: "create",
            fields: {
              firstName: person.firstName.trim() ? person.firstName : null,
              lastName: person.lastName,
              email: person.email.trim() ? person.email : null,
              phone: person.phone.trim() ? person.phone : null,
            },
          }
        : { mode: "reuse", ...(contact.id ? { id: contact.id } : {}) },
    company:
      companyMode === "none"
        ? { mode: "none" }
        : companyMode === "create"
          ? { mode: "create", fields: { name: companyName } }
          : { mode: "reuse", ...(company.id ? { id: company.id } : {}) },
    ...(withDeal && pipeline ? { deal: { title: deal.title, amount: deal.amount.trim(), pipelineId: pipeline.id, stageId } } : {}),
  });

  const submit = () => {
    setErrors({});
    const request = body();
    const parsed = convertLeadInput.safeParse(request);
    if (!parsed.success) {
      const found: Errors = {};
      for (const issue of parsed.error.issues) {
        const path = issue.path.map(String).join(".");
        found[path] ??= issue.message;
      }
      if (found["deal.amount"] && !deal.amount.trim()) found["deal.amount"] = "Enter an amount.";
      setErrors(found);
      const first = Object.keys(found)[0];
      if (first) document.getElementById(fieldId[first] ?? "")?.focus();
      return;
    }
    save.mutate(request, {
      onSuccess: (result) => onDone(result),
      onError: (error) => {
        if (!(error instanceof ApiFailure)) return;
        const ending = closing[error.code];
        if (ending) return onRefused(ending);
        if (error.code === "IDEMPOTENCY_CONFLICT") key.current = newKey();
        const mapped = fieldMessages[error.code];
        if (mapped) setErrors({ [mapped[0]]: mapped[1] });
        else if (error.code === "INVALID_INPUT") setErrors(error.details);
      },
    });
  };

  const pending = save.isPending;
  const failure = save.error;
  // A field error already explains these refusals; the banner is for everything else.
  const banner =
    failure && !(failure instanceof ApiFailure && (fieldMessages[failure.code] || failure.code === "INVALID_INPUT" || closing[failure.code]))
      ? {
          message:
            failure instanceof ApiFailure && failure.code === "OWNER_INACTIVE"
              ? "This lead's owner is no longer active, so the new records would have no owner. Reassign the lead first."
              : failureMessage(failure),
          requestId: failure instanceof ApiFailure ? failure.requestId : undefined,
        }
      : null;
  const currency = settings.data?.currency;
  const name = leadName(lead);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent
        title={`Convert ${name}`}
        description={`The new records will belong to ${lead.ownerName ?? "the lead's owner"}. Fields marked * are required.`}
        className="w-[min(40rem,calc(100vw-2rem))] max-md:inset-0 max-md:h-svh max-md:max-h-none max-md:w-full max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none"
      >
        <form
          noValidate
          aria-label={`Convert ${name}`}
          className="grid gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {banner && <ErrorState message={banner.message} requestId={banner.requestId} />}
          <fieldset disabled={pending} className="m-0 grid min-w-0 gap-6 border-0 p-0">
            <section aria-labelledby="convert-contact" className="grid gap-4">
              <h3 id="convert-contact" className="m-0 text-base font-semibold">
                Contact
              </h3>
              <RadioGroupField<ContactMode>
                name="convert-contact-mode"
                legend="Contact"
                className="[&>legend]:sr-only"
                value={contactMode}
                onChange={(mode) => {
                  setContactMode(mode);
                  setErrors({});
                }}
                options={[
                  { value: "create", label: "Create a new contact", description: "From the lead's details" },
                  { value: "reuse", label: "Use an existing contact", description: "Its details are not changed" },
                ]}
              />
              {contactMode === "create" ? (
                <div className="grid gap-4 md:grid-cols-2">
                  <FormField
                    id="convert-first-name"
                    label="First name"
                    autoComplete="off"
                    maxLength={200}
                    value={person.firstName}
                    onChange={(event) => setPerson({ ...person, firstName: event.target.value })}
                    error={errors["contact.fields.firstName"]}
                  />
                  <FormField
                    id="convert-last-name"
                    label="Last name"
                    required
                    autoComplete="off"
                    maxLength={200}
                    value={person.lastName}
                    onChange={(event) => setPerson({ ...person, lastName: event.target.value })}
                    error={errors["contact.fields.lastName"]}
                  />
                  <fieldset
                    className="m-0 grid min-w-0 gap-4 border-0 p-0 md:col-span-2 md:grid-cols-2"
                    aria-describedby={errors["contact.fields.emailOrPhone"] ? "convert-method-error" : "convert-method-hint"}
                  >
                    <legend className="label-required mb-2 p-0 text-meta font-medium text-ink">Email or phone</legend>
                    <FormField
                      id="convert-email"
                      label="Email"
                      type="email"
                      autoComplete="off"
                      maxLength={254}
                      value={person.email}
                      onChange={(event) => setPerson({ ...person, email: event.target.value })}
                      error={errors["contact.fields.email"]}
                    />
                    <FormField
                      id="convert-phone"
                      label="Phone"
                      type="tel"
                      autoComplete="off"
                      maxLength={32}
                      value={person.phone}
                      onChange={(event) => setPerson({ ...person, phone: event.target.value })}
                      error={errors["contact.fields.phone"]}
                    />
                    {errors["contact.fields.emailOrPhone"] ? (
                      <span role="alert" id="convert-method-error" className="text-sm text-danger md:col-span-2">
                        {errors["contact.fields.emailOrPhone"]}
                      </span>
                    ) : (
                      <span id="convert-method-hint" className="text-sm text-ink-muted md:col-span-2">
                        Enter at least one.
                      </span>
                    )}
                  </fieldset>
                </div>
              ) : (
                <ContactPicker
                  workspaceId={workspaceId}
                  id="convert-contact-id"
                  label="Contact"
                  required
                  value={contact.id}
                  onChange={(id, label) => {
                    setContact({ id, name: label });
                    setErrors({});
                  }}
                  error={errors["contact.id"]}
                />
              )}
            </section>

            <section aria-labelledby="convert-company" className="grid gap-4 border-t border-border-subtle pt-5">
              <h3 id="convert-company" className="m-0 text-base font-semibold">
                Company
              </h3>
              <RadioGroupField<CompanyMode>
                name="convert-company-mode"
                legend="Company"
                className="[&>legend]:sr-only"
                value={companyMode}
                onChange={(mode) => {
                  setCompanyMode(mode);
                  setErrors({});
                }}
                options={[
                  { value: "none", label: "No company" },
                  { value: "create", label: "Create a company" },
                  { value: "reuse", label: "Use an existing company" },
                ]}
              />
              {companyMode === "create" && (
                <FormField
                  id="convert-company-name"
                  label="Company name"
                  required
                  autoComplete="off"
                  maxLength={200}
                  value={companyName}
                  onChange={(event) => setCompanyName(event.target.value)}
                  error={errors["company.fields.name"]}
                  hint={contactMode === "create" ? "The new contact is linked to this company." : undefined}
                />
              )}
              {companyMode === "create" && <CompanyHints workspaceId={workspaceId} input={open ? companyHintInput(companyName, "") : null} />}
              {companyMode === "reuse" && (
                <CompanyPicker
                  workspaceId={workspaceId}
                  id="convert-company-id"
                  label="Company"
                  value={company.id}
                  selectedLabel={company.name || undefined}
                  emptyLabel="Choose a company"
                  onChange={(id, label) => {
                    setCompany({ id, name: label });
                    setErrors({});
                  }}
                  error={errors["company.id"]}
                />
              )}
            </section>

            <section aria-labelledby="convert-deal" className="grid gap-4 border-t border-border-subtle pt-5">
              <h3 id="convert-deal" className="m-0 text-base font-semibold">
                Deal
              </h3>
              {startable.length === 0 ? (
                pipelines.isPending ? (
                  // The "Also create a deal" row, until the pipelines are known.
                  <div className="flex items-center gap-2">
                    <p role="status" className="sr-only">
                      Loading pipelines…
                    </p>
                    <Skeleton className="size-4" />
                    <Skeleton className="h-4 w-36" />
                  </div>
                ) : failureScope(pipelines) === "load" ? (
                  // A failed load is not "no pipelines": say so, keep the rest of the conversion usable.
                  <ErrorState
                    message={failureMessage(pipelines.error)}
                    requestId={failureReference(pipelines.error)}
                    onRetry={() => void pipelines.refetch()}
                  />
                ) : (
                  <p className="m-0 text-sm text-ink-muted">
                    No pipeline has an open stage yet, so a deal can't be added here.
                  </p>
                )
              ) : (
                <div className="flex items-center gap-2 text-sm">
                  <Checkbox
                    id="convert-with-deal"
                    checked={withDeal}
                    onCheckedChange={(next) => {
                      setWithDeal(next === true);
                      setErrors({});
                    }}
                  />
                  <label htmlFor="convert-with-deal">Also create a deal</label>
                </div>
              )}
              {withDeal && pipeline && (
                <FormField
                  id="convert-deal-title"
                  label="Deal title"
                  required
                  autoComplete="off"
                  maxLength={200}
                  value={deal.title}
                  onChange={(event) => setDeal({ ...deal, title: event.target.value })}
                  error={errors["deal.title"]}
                />
              )}
              {withDeal && pipeline && (
                <div className="grid gap-4 md:grid-cols-2">
                  <FormField
                    id="convert-deal-amount"
                    label={currency ? `Amount (${currency})` : "Amount"}
                    required
                    inputMode="decimal"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={19}
                    value={deal.amount}
                    onChange={(event) => setDeal({ ...deal, amount: event.target.value })}
                    error={errors["deal.amount"]}
                    hint="Such as 1500 or 1500.50."
                  />
                  {startable.length > 1 ? (
                    <SelectField
                      id="convert-deal-pipeline"
                      label="Pipeline"
                      required
                      value={pipeline.id}
                      options={startable.map((p) => ({ value: p.id, label: p.name }))}
                      onValueChange={(value) => setDeal({ ...deal, pipelineId: value, stageId: "" })}
                      error={errors["deal.pipelineId"]}
                    />
                  ) : (
                    <div className="grid content-start gap-2">
                      <span className="text-sm font-semibold">Pipeline</span>
                      <span className="flex h-(--control-height) items-center text-sm [overflow-wrap:anywhere]">{pipeline.name}</span>
                    </div>
                  )}
                  <SelectField
                    id="convert-deal-stage"
                    label="Stage"
                    required
                    hint="Deals start in an Open stage."
                    value={stageId}
                    options={stages.map((s) => ({ value: s.id, label: `${s.name} · ${s.probability} %` }))}
                    onValueChange={(value) => setDeal({ ...deal, stageId: value })}
                    error={errors["deal.stageId"]}
                  />
                </div>
              )}
            </section>
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={pending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={pending}>
              {pending ? "Converting…" : "Convert lead"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Where focus goes for the first error of a path. */
const fieldId: Record<string, string> = {
  "contact.fields.firstName": "convert-first-name",
  "contact.fields.lastName": "convert-last-name",
  "contact.fields.email": "convert-email",
  "contact.fields.phone": "convert-phone",
  "contact.fields.emailOrPhone": "convert-email",
  "contact.id": "convert-contact-id",
  "company.fields.name": "convert-company-name",
  "company.id": "convert-company-id",
  "deal.title": "convert-deal-title",
  "deal.amount": "convert-deal-amount",
  "deal.pipelineId": "convert-deal-pipeline",
  "deal.stageId": "convert-deal-stage",
};
