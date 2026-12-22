"use client";
import { DateField } from "../../components/shared/date-field";
import { earliestDate } from "@folio/contracts/customers";
import {
  contactLimitMessage,
  createDealInput,
  dealContactLimit,
  dealFieldRules,
  updateDealInput,
} from "@folio/contracts/sales";
import { Star, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { afterGesture } from "../../lib/after-gesture";
import { CompanyPicker, ContactPicker, useOwnerOptions } from "../customers/public";
import { CustomFieldInputs, TagPicker, useCustomFieldDraft, useTagDraft } from "../customization/public";
import { ApiFailure, useWorkspaceSettings } from "../tenancy/public";
import { dealsApi, type CreateDealBody, type Deal, type Pipeline, type UpdateDealBody } from "./api";
import { dealFailure } from "./labels";
import { useDealCommand } from "./queries";

interface Values {
  title: string;
  amount: string;
  pipelineId: string;
  stageId: string;
  companyId: string;
  owner: string;
  expectedCloseDate: string;
}
type Field = keyof Values;
interface ChosenContact {
  contactId: string;
  name: string;
  isPrimary: boolean;
}
const UNASSIGNED = "unassigned";
const SELF = "";

const rule = (field: keyof typeof dealFieldRules, optional = false) => (value: string) => {
  if (optional && !value.trim()) return true;
  if (field === "amount" && !value.trim()) return "Enter an amount.";
  const result = dealFieldRules[field].safeParse(value);
  return result.success || (result.error.issues[0]?.message ?? "Check this field.");
};
const formField = (name: string): Field | "contacts" | undefined => {
  if (name === "ownerMembershipId") return "owner";
  if (name.startsWith("contacts")) return "contacts";
  return (["title", "amount", "pipelineId", "stageId", "companyId", "expectedCloseDate"] as const).find((f) => f === name);
};
/** Active Open stages: where a deal can start (BR-SAL-001). */
const openStages = (pipeline: Pipeline | undefined) =>
  (pipeline?.stages ?? []).filter((stage) => stage.category === "OPEN" && stage.archivedAt === null);

/**
 * Create and edit form for deals: a title, an amount in the workspace currency and an Open stage are required, marked
 * `*`; company, contacts (one may be primary), owner and expected close date are optional. A 40rem dialog from 768 px,
 * full page below it. Editing changes title, amount, company and expected close date; a closed deal's amount is
 * read-only (BR-SAL-016). Owner changes use Reassign; contacts are managed on the deal.
 */
export function DealFormDialog({
  workspaceId,
  deal,
  pipelines,
  defaultPipelineId,
  defaultStageId,
  open,
  onOpenChange,
  onSaved,
}: {
  workspaceId: string;
  deal?: Deal | undefined;
  /** Active pipelines with their stages, for a new deal. */
  pipelines: readonly Pipeline[];
  defaultPipelineId?: string | undefined;
  /** An Open stage of the default pipeline to start in, such as the board column "New deal" was chosen from. */
  defaultStageId?: string | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (deal: Deal, created: boolean) => void;
}) {
  const settings = useWorkspaceSettings(workspaceId);
  const owners = useOwnerOptions(workspaceId);
  const currency = settings.data?.currency ?? "";
  const editing = Boolean(deal);
  const closed = Boolean(deal?.closedAt);
  const [failure, setFailure] = useState<unknown>(null);
  const [contacts, setContacts] = useState<ChosenContact[]>([]);
  const [contactsError, setContactsError] = useState<string>();
  const [companyName, setCompanyName] = useState<string>();
  const initial = useMemo((): Values => {
    const pipeline = pipelines.find((p) => p.id === defaultPipelineId) ?? pipelines[0];
    return {
      title: deal?.title ?? "",
      amount: deal?.amount ?? "",
      pipelineId: deal?.pipeline.id ?? pipeline?.id ?? "",
      stageId: deal?.stage.id ?? openStages(pipeline).find((s) => s.id === defaultStageId)?.id ?? openStages(pipeline)[0]?.id ?? "",
      companyId: deal?.company?.id ?? "",
      owner: SELF,
      expectedCloseDate: deal?.expectedCloseDate ?? "",
    };
  }, [deal, pipelines, defaultPipelineId, defaultStageId]);
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    setValue,
    trigger,
    formState: { errors, dirtyFields },
  } = useForm<Values>({ defaultValues: initial });
  const custom = useCustomFieldDraft(workspaceId, "DEAL", deal?.customFields, "deal");
  const tags = useTagDraft(deal?.tagIds);
  const pipelineId = useWatch({ control, name: "pipelineId" });
  const stages = openStages(pipelines.find((p) => p.id === pipelineId));

  // Opening starts clean. While open, only a newer version of the deal (refetched after a conflict) reloads the fields,
  // and the conflict message stays so the user knows why; anything else that re-renders keeps what was typed.
  const opened = useRef(false);
  const shown = useRef<Deal | undefined>(undefined);
  useEffect(() => {
    if (!open) {
      opened.current = false;
      return;
    }
    const fresh = !opened.current;
    if (!fresh && shown.current === deal) return;
    opened.current = true;
    shown.current = deal;
    reset(initial);
    setCompanyName(deal?.company && !deal.company.restricted ? (deal.company.name ?? undefined) : undefined);
    if (!fresh) return;
    custom.reset();
    tags.reset();
    setFailure(null);
    setContacts([]);
    setContactsError(undefined);
  }, [open, initial, deal, reset, custom.reset, tags.reset]);

  const save = useDealCommand(
    workspaceId,
    (command: { kind: "create"; body: CreateDealBody } | { kind: "update"; id: string; body: UpdateDealBody }) =>
      command.kind === "update" ? dealsApi.update(workspaceId, command.id, command.body) : dealsApi.create(workspaceId, command.body),
  );

  const fail = (field: Field, message: string, focus: boolean) => setError(field, { message }, { shouldFocus: focus });
  // Checked on leaving a field, after the gesture that moved focus has finished.
  const checked = (field: Field, validate: (value: string) => true | string) =>
    register(field, {
      validate,
      onBlur: () => afterGesture(() => void trigger(field)),
      onChange: () => {
        if (errors[field]) void trigger(field);
      },
    });

  const submit = handleSubmit((values) => {
    setFailure(null);
    setContactsError(undefined);
    const extra = custom.body(deal ? "update" : "create");
    if (!extra.ok) return;
    const command = deal
      ? ({
          kind: "update",
          id: deal.id,
          body: {
            expectedVersion: deal.version,
            ...(dirtyFields.title && { title: values.title }),
            ...(dirtyFields.amount && !closed && { amount: values.amount.trim() }),
            ...(dirtyFields.companyId && { companyId: values.companyId || null }),
            ...(dirtyFields.expectedCloseDate && { expectedCloseDate: values.expectedCloseDate || null }),
            ...(extra.customFields && { customFields: extra.customFields }),
            ...tags.body("update"),
          },
        } as const)
      : ({
          kind: "create",
          body: {
            title: values.title,
            amount: values.amount.trim(),
            pipelineId: values.pipelineId,
            stageId: values.stageId,
            ...(values.companyId && { companyId: values.companyId }),
            ...(contacts.length > 0 && { contacts: contacts.map(({ contactId, isPrimary }) => ({ contactId, isPrimary })) }),
            ...(values.expectedCloseDate && { expectedCloseDate: values.expectedCloseDate }),
            ...(extra.customFields && { customFields: extra.customFields }),
            ...tags.body("create"),
            ...(owners.me?.role !== "REP" && values.owner !== SELF
              ? { ownerMembershipId: values.owner === UNASSIGNED ? null : values.owner }
              : {}),
          },
        } as const);
    const parsed = command.kind === "update" ? updateDealInput.safeParse(command.body) : createDealInput.safeParse(command.body);
    if (!parsed.success) {
      // Field rules already passed, so only "nothing changed" can fail for an edit: close without a request.
      if (command.kind === "update" && parsed.error.issues.every((issue) => issue.path[0] === "body")) return onOpenChange(false);
      parsed.error.issues.forEach((issue, index) => {
        const field = formField(String(issue.path[0]));
        if (field === "contacts") setContactsError(issue.message);
        else if (field) fail(field, issue.message, index === 0);
      });
      return;
    }
    save.mutate(command, {
      onSuccess: (saved) => {
        if (!saved) return;
        onOpenChange(false);
        onSaved(saved, !deal);
      },
      onError: (error) => {
        setFailure(error);
        if (!(error instanceof ApiFailure)) return;
        for (const [name, message] of Object.entries(error.details)) {
          const field = formField(name);
          if (field === "contacts") setContactsError(message);
          else if (field) fail(field, message, false);
        }
        custom.showServerErrors(error.details);
        tags.showServerErrors(error.details);
        if (["STAGE_NOT_OPEN", "STAGE_ARCHIVED", "STAGE_NOT_IN_PIPELINE"].includes(error.code)) fail("stageId", dealFailure(error)?.message ?? "", false);
        if (error.code === "COMPANY_ARCHIVED") fail("companyId", dealFailure(error)?.message ?? "", false);
        if (error.code === "CONTACT_ARCHIVED") setContactsError(dealFailure(error)?.message);
      },
    });
  },
  // A built-in field failed first: report the custom fields' problems with it, not on a later attempt.
  () => {
    custom.body(deal ? "update" : "create", false);
  });

  const ownerChoices = [
    { value: SELF, label: "Me" },
    ...owners.options.filter((o) => o.value !== owners.me?.membershipId),
    ...(owners.canUnassign ? [{ value: UNASSIGNED, label: "Unassigned" }] : []),
  ];
  const pending = save.isPending;
  const problem = dealFailure(failure);
  const amountLabel = currency ? `Amount (${currency})` : "Amount";
  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent
        title={editing ? "Edit deal" : "New deal"}
        unsaved={Object.keys(dirtyFields).length > 0 || contacts.length > 0 || custom.dirty || tags.dirty}
        description="Fields marked * are required."
        className="w-[min(40rem,calc(100vw-2rem))] max-md:inset-0 max-md:h-svh max-md:max-h-none max-md:w-full max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none"
      >
        <form noValidate onSubmit={submit} className="grid gap-5" aria-label={editing ? "Edit deal" : "New deal"}>
          {problem && (
            <ErrorState tone={problem.stale ? "warning" : "danger"} message={problem.message} requestId={problem.requestId} />
          )}
          <fieldset disabled={pending} className="m-0 grid min-w-0 gap-5 border-0 p-0">
            <FormField
              id="deal-title"
              label="Title"
              required
              autoComplete="off"
              maxLength={200}
              {...checked("title", rule("title"))}
              error={errors.title?.message}
            />
            <div className="grid gap-5 md:grid-cols-2">
              <FormField
                id="deal-amount"
                label={amountLabel}
                required
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                maxLength={19}
                readOnly={closed}
                hint={closed ? "A closed deal's amount can't change. Reopen it first." : "Such as 1500 or 1500.50."}
                {...checked("amount", rule("amount"))}
                error={errors.amount?.message}
              />
              <Controller
                control={control}
                name="expectedCloseDate"
                // A date already saved is not sent again, so it never blocks an edit to something else.
                rules={{ validate: (value) => value === deal?.expectedCloseDate || rule("expectedCloseDate", true)(value) }}
                render={({ field }) => (
                  <DateField
                    id="deal-close-date"
                    label="Expected close date"
                    min={earliestDate}
                    value={field.value}
                    ref={field.ref}
                    onValueChange={(value) => {
                      field.onChange(value);
                      if (errors.expectedCloseDate) void trigger("expectedCloseDate");
                    }}
                    onBlur={() => {
                      field.onBlur();
                      afterGesture(() => void trigger("expectedCloseDate"));
                    }}
                    error={errors.expectedCloseDate?.message}
                  />
                )}
              />
            </div>
            {!editing && (
              <div className="grid gap-5 md:grid-cols-2">
                {pipelines.length > 1 ? (
                  <Controller
                    control={control}
                    name="pipelineId"
                    render={({ field }) => (
                      <SelectField
                        id="deal-pipeline"
                        label="Pipeline"
                        required
                        options={pipelines.map((p) => ({ value: p.id, label: p.name }))}
                        value={field.value}
                        onValueChange={(value) => {
                          field.onChange(value);
                          setValue("stageId", openStages(pipelines.find((p) => p.id === value))[0]?.id ?? "");
                        }}
                        onBlur={field.onBlur}
                        ref={field.ref}
                        error={errors.pipelineId?.message}
                      />
                    )}
                  />
                ) : (
                  <div className="grid content-start gap-2">
                    <span className="text-sm font-semibold">Pipeline</span>
                    <span className="flex h-(--control-height) items-center text-sm [overflow-wrap:anywhere]">{pipelines[0]?.name}</span>
                  </div>
                )}
                <Controller
                  control={control}
                  name="stageId"
                  rules={{ required: "Choose a stage." }}
                  render={({ field }) => (
                    <SelectField
                      id="deal-stage"
                      label="Stage"
                      required
                      hint="Deals start in an Open stage."
                      options={stages.map((s) => ({ value: s.id, label: `${s.name} · ${s.probability} %` }))}
                      value={field.value}
                      onValueChange={field.onChange}
                      onBlur={field.onBlur}
                      ref={field.ref}
                      error={errors.stageId?.message}
                    />
                  )}
                />
              </div>
            )}
            <Controller
              control={control}
              name="companyId"
              render={({ field }) => (
                <CompanyPicker
                  workspaceId={workspaceId}
                  id="deal-company"
                  label="Company"
                  value={field.value}
                  selectedLabel={companyName ?? (deal?.company?.restricted ? "Restricted company" : undefined)}
                  emptyLabel="No company"
                  onChange={(next, name) => {
                    field.onChange(next);
                    setCompanyName(name || undefined);
                  }}
                  error={errors.companyId?.message}
                />
              )}
            />
            {!editing && (
              <DealContactsField
                workspaceId={workspaceId}
                contacts={contacts}
                onChange={(next) => {
                  setContacts(next);
                  setContactsError(undefined);
                }}
                error={contactsError}
              />
            )}
            {!editing &&
              (owners.me?.role === "REP" ? (
                <p className="m-0 text-sm text-ink-muted">You will own this deal.</p>
              ) : (
                <Controller
                  control={control}
                  name="owner"
                  render={({ field }) => (
                    <ComboboxField
                      id="deal-owner"
                      label="Owner"
                      value={field.value}
                      onChange={field.onChange}
                      options={ownerChoices}
                      searchPlaceholder="Search members"
                      emptyText="No member matches."
                      hint={
                        owners.me?.role === "MANAGER"
                          ? "You or a member of a team you manage."
                          : "Any active member, or leave it unassigned."
                      }
                      error={errors.owner?.message}
                    />
                  )}
                />
              ))}
            <TagPicker workspaceId={workspaceId} idPrefix="deal" draft={tags} />
            <CustomFieldInputs draft={custom} />
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={pending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={pending || (!editing && stages.length === 0)}>
              {pending ? (editing ? "Saving…" : "Creating…") : editing ? "Save changes" : "Create deal"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A new deal's contacts: add from the picker, mark one primary, remove (BR-SAL-017: at most one primary, 50 in all). */
function DealContactsField({
  workspaceId,
  contacts,
  onChange,
  error,
}: {
  workspaceId: string;
  contacts: ChosenContact[];
  onChange: (contacts: ChosenContact[]) => void;
  error?: string | undefined;
}) {
  const full = contacts.length >= dealContactLimit;
  return (
    <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0" aria-describedby={error ? "deal-contacts-error" : undefined}>
      <legend className="mb-2 p-0 text-meta font-medium text-ink">Contacts</legend>
      {contacts.length > 0 && (
        <ul className="m-0 grid list-none gap-2 p-0">
          {contacts.map((contact) => (
            <li key={contact.contactId} className="flex min-w-0 items-center gap-2 rounded-control border border-border-subtle px-3 py-2">
              <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">{contact.name}</span>
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={contact.isPrimary}
                onClick={() =>
                  onChange(contacts.map((c) => ({ ...c, isPrimary: c.contactId === contact.contactId ? !c.isPrimary : false })))
                }
              >
                <Star aria-hidden="true" className={contact.isPrimary ? "fill-current text-action" : undefined} />
                {contact.isPrimary ? "Primary" : "Make primary"}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={`Remove ${contact.name}`}
                onClick={() => onChange(contacts.filter((c) => c.contactId !== contact.contactId))}
              >
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ContactPicker
        workspaceId={workspaceId}
        id="deal-add-contact"
        label="Add a contact"
        value=""
        placeholder={full ? contactLimitMessage : "Choose a contact"}
        disabled={full}
        exclude={contacts.map((c) => c.contactId)}
        onChange={(contactId, name) =>
          contactId && onChange([...contacts, { contactId, name, isPrimary: contacts.length === 0 }])
        }
        hint="The first contact you add is the primary one; you can change it."
      />
      {error && (
        <span role="alert" id="deal-contacts-error" className="text-sm text-danger">
          {error}
        </span>
      )}
    </fieldset>
  );
}
