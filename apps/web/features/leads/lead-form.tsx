"use client";
import {
  contactMethodField,
  contactMethodMessage,
  createLeadInput,
  lastNameMessage,
  leadFieldRules,
  updateLeadInput,
} from "@folio/contracts/leads";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { afterGesture } from "../../lib/after-gesture";
import { ContactMethodGroup, PhoneFields, checkPhone, personHintInput, useOwnerOptions } from "../customers/public";
import { ApiFailure, failureMessage, useWorkspaceSettings } from "../tenancy/public";
import { leadsApi, type CreateLeadBody, type Lead, type LeadSource, type UpdateLeadBody } from "./api";
import { CustomFieldInputs, TagPicker, useCustomFieldDraft, usePickList, useTagDraft } from "../customization/public";
import { LeadHints } from "./lead-hints";
import { useLeadCommand } from "./queries";

interface Values {
  firstName: string;
  lastName: string;
  companyName: string;
  email: string;
  phone: string;
  phoneRegion: string;
  source: string;
  owner: string;
}
const fields = ["firstName", "lastName", "companyName", "email", "phone", "phoneRegion", "source", "owner"] as const;
type Field = (typeof fields)[number];
type RuleField = keyof typeof leadFieldRules;
const UNASSIGNED = "unassigned";
const SELF = "";

/** What a new lead starts with when it comes from somewhere else, such as an email's sender. */
export type LeadPrefill = Partial<Pick<Values, "firstName" | "lastName" | "companyName" | "email">>;

const fromLead = (lead: Lead | undefined, region: string, prefill?: LeadPrefill): Values => ({
  firstName: lead?.firstName ?? prefill?.firstName ?? "",
  lastName: lead?.lastName ?? prefill?.lastName ?? "",
  companyName: lead?.companyName ?? prefill?.companyName ?? "",
  email: lead?.email ?? prefill?.email ?? "",
  phone: lead?.phone ?? "",
  phoneRegion: region,
  source: lead?.source ?? "",
  owner: SELF,
});

const rule = (field: RuleField) => (value: string) => {
  const result = leadFieldRules[field].safeParse(value);
  return result.success || (result.error.issues[0]?.message ?? "Check this field.");
};
const formField = (name: string): Field | undefined =>
  name === "ownerMembershipId" ? "owner" : fields.find((field) => field === name);

/**
 * Capture and edit form for leads: a 40rem dialog from 768 px, full page below it. Required (BR-LEA-010): the last
 * name, marked `*`, and an email or phone, marked as one required group; the company name is optional (B2C leads have
 * none). Fields are checked on leaving them against the shared contract; server field errors land on the same fields.
 * Editing never changes status or owner. With `createWith`, a new lead is created by that call instead (for example
 * from a conversation, which links it in the same step) and `onCreatedWith` runs in place of `onSaved`.
 */
export function LeadFormDialog({
  workspaceId,
  lead,
  open,
  onOpenChange,
  onSaved,
  prefill,
  createWith,
  onCreatedWith,
}: {
  workspaceId: string;
  lead?: Lead | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (lead: Lead, created: boolean) => void;
  prefill?: LeadPrefill | undefined;
  createWith?: ((body: CreateLeadBody) => Promise<unknown>) | undefined;
  onCreatedWith?: (() => void) | undefined;
}) {
  const settings = useWorkspaceSettings(workspaceId);
  const owners = useOwnerOptions(workspaceId);
  const sources = usePickList(workspaceId, "LEAD_SOURCE");
  const custom = useCustomFieldDraft(workspaceId, "LEAD", lead?.customFields, "lead");
  const tags = useTagDraft(lead?.tagIds);
  const defaultRegion = settings.data?.defaultPhoneRegion ?? "";
  const editing = Boolean(lead);
  const [failure, setFailure] = useState<unknown>(null);
  // The email-or-phone group's error (it belongs to neither field alone).
  const [methodError, setMethodError] = useState<string>();
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    getValues,
    getFieldState,
    setValue,
    trigger,
    formState: { errors, dirtyFields },
  } = useForm<Values>({ defaultValues: fromLead(lead, defaultRegion, prefill) });
  // Look-alike leads and contacts by email or phone while the dialog is open.
  const [hintEmail, hintPhone, hintRegion] = useWatch({ control, name: ["email", "phone", "phoneRegion"] });
  const hintInput = open ? personHintInput(hintEmail, hintPhone, hintRegion) : null;

  // Opening, or another version of the lead, starts clean. The workspace's default region can arrive after the dialog
  // opened: it then fills in an untouched region only, so nothing typed or reported is lost.
  const opened = useRef(false);
  const shown = useRef<Lead | undefined>(undefined);
  useEffect(() => {
    if (!open) {
      opened.current = false;
      return;
    }
    if (opened.current && shown.current === lead) {
      if (!getFieldState("phoneRegion").isDirty) setValue("phoneRegion", defaultRegion);
      return;
    }
    opened.current = true;
    shown.current = lead;
    reset(fromLead(lead, defaultRegion, prefill));
    custom.reset();
    tags.reset();
    setFailure(null);
    setMethodError(undefined);
  }, [open, lead, prefill, defaultRegion, reset, getFieldState, setValue, custom.reset, tags.reset]);

  const save = useLeadCommand(
    workspaceId,
    (command: { kind: "create"; body: CreateLeadBody } | { kind: "update"; id: string; body: UpdateLeadBody }) =>
      command.kind === "update"
        ? leadsApi.update(workspaceId, command.id, command.body)
        : createWith
          ? createWith(command.body).then(() => undefined)
          : leadsApi.create(workspaceId, command.body),
  );

  const fail = (field: Field, message: string, focus: boolean) => setError(field, { message }, { shouldFocus: focus });
  // Checked on leaving a field, after the gesture that moved focus has finished.
  const checked = (field: Field, validate: (value: string) => true | string) =>
    register(field, {
      validate,
      onBlur: () => afterGesture(() => void trigger(field)),
      onChange: () => {
        if (field === "email" || field === "phone") setMethodError(undefined);
        if (errors[field]) void trigger(field);
      },
    });
  const phoneRule = (value: string) => checkPhone(value, getValues("phoneRegion"), lead?.phone);

  const submit = handleSubmit((values) => {
    setFailure(null);
    // A last name, and an email or phone. Older leads without them are completed when edited.
    if (!values.lastName.trim()) return fail("lastName", lastNameMessage, true);
    if (!values.email.trim() && !values.phone.trim()) {
      setMethodError(contactMethodMessage);
      return document.getElementById("lead-email")?.focus();
    }
    const extra = custom.body(lead ? "update" : "create");
    if (!extra.ok) return;
    const phone = values.phone.trim();
    const changes: Omit<UpdateLeadBody, "expectedVersion"> = {};
    if (extra.customFields) changes.customFields = extra.customFields;
    Object.assign(changes, tags.body(lead ? "update" : "create"));
    if (!lead || dirtyFields.lastName) changes.lastName = values.lastName;
    for (const field of ["firstName", "companyName", "email"] as const) {
      if (lead && !dirtyFields[field]) continue;
      const value = values[field];
      if (value.trim()) changes[field] = value;
      else if (lead) changes[field] = null;
    }
    if (!lead || dirtyFields.phone || dirtyFields.phoneRegion) {
      if (phone) changes.phone = phone;
      else if (lead) changes.phone = null;
      if (phone && !phone.startsWith("+") && values.phoneRegion) changes.phoneRegion = values.phoneRegion;
    }
    if (!lead || dirtyFields.source) {
      if (values.source) changes.source = values.source as LeadSource;
      else if (lead) changes.source = null;
    }
    const command = lead
      ? ({ kind: "update", id: lead.id, body: { ...changes, expectedVersion: lead.version } } as const)
      : ({
          kind: "create",
          body: {
            ...changes,
            lastName: values.lastName,
            ...(owners.me?.role !== "REP" && values.owner !== SELF
              ? { ownerMembershipId: values.owner === UNASSIGNED ? null : values.owner }
              : {}),
          },
        } as const);
    const parsed = command.kind === "update" ? updateLeadInput.safeParse(command.body) : createLeadInput.safeParse(command.body);
    if (!parsed.success) {
      // Field rules already passed, so only the "nothing changed" rule can fail here: close without a request.
      if (parsed.error.issues.every((issue) => issue.path[0] === "body")) return onOpenChange(false);
      parsed.error.issues.forEach((issue, index) => {
        if (issue.path[0] === contactMethodField) setMethodError(issue.message);
        const field = formField(String(issue.path[0]));
        if (field) fail(field, issue.message, index === 0);
      });
      return;
    }
    save.mutate(command, {
      onSuccess: (saved) => {
        if (!lead && createWith) {
          onOpenChange(false);
          onCreatedWith?.();
          return;
        }
        if (!saved) return;
        onOpenChange(false);
        onSaved?.(saved, !lead);
      },
      onError: (error) => {
        setFailure(error);
        if (error instanceof ApiFailure) {
          for (const [name, message] of Object.entries(error.details)) {
            const field = formField(name);
            if (field) fail(field, message, false);
            if (name === contactMethodField) setMethodError(message);
          }
          custom.showServerErrors(error.details);
          tags.showServerErrors(error.details);
        }
      },
    });
  },
  // A field rule failed first: report the email-or-phone rule with it, not on a later attempt.
  () => {
    if (!getValues("email").trim() && !getValues("phone").trim()) setMethodError(contactMethodMessage);
    custom.body(lead ? "update" : "create", false);
  });

  const ownerChoices = [
    { value: SELF, label: "Me" },
    ...owners.options.filter((o) => o.value !== owners.me?.membershipId),
    ...(owners.canUnassign ? [{ value: UNASSIGNED, label: "Unassigned" }] : []),
  ];
  const pending = save.isPending;
  const finalLead = failure instanceof ApiFailure && failure.code === "LEAD_FINAL";
  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent
        title={editing ? "Edit lead" : "New lead"}
        unsaved={Object.keys(dirtyFields).length > 0 || custom.dirty || tags.dirty}
        description="Fields marked * are required."
        className="w-[min(40rem,calc(100vw-2rem))] max-md:inset-0 max-md:h-svh max-md:max-h-none max-md:w-full max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none"
      >
        <form noValidate onSubmit={submit} className="grid gap-5" aria-label={editing ? "Edit lead" : "New lead"}>
          {failure !== null && (
            <ErrorState
              tone={failure instanceof ApiFailure && failure.status === 409 ? "warning" : "danger"}
              message={
                failure instanceof ApiFailure && failure.code === "VERSION_CONFLICT"
                  ? "Someone else changed this lead. Your changes were not saved. Close this form to see the latest version."
                  : finalLead
                    ? "This lead was converted or disqualified meanwhile, so it can't be edited. Close this form to see it."
                    : failureMessage(failure)
              }
              requestId={failure instanceof ApiFailure ? failure.requestId : undefined}
            />
          )}
          <fieldset disabled={pending} className="m-0 grid min-w-0 gap-5 border-0 p-0">
            <div className="grid gap-5 md:grid-cols-2">
              <FormField
                id="lead-first-name"
                label="First name"
                autoComplete="off"
                maxLength={400}
                {...checked("firstName", rule("firstName"))}
                error={errors.firstName?.message}
              />
              <FormField
                id="lead-last-name"
                label="Last name"
                required
                autoComplete="off"
                maxLength={400}
                {...checked("lastName", rule("lastName"))}
                error={errors.lastName?.message}
              />
            </div>
            <FormField
              id="lead-company-name"
              label="Company name"
              autoComplete="off"
              maxLength={400}
              hint="Optional. Free text, not linked to a company record."
              {...checked("companyName", rule("companyName"))}
              error={errors.companyName?.message}
            />
            <ContactMethodGroup idPrefix="lead" error={methodError}>
              <FormField
                id="lead-email"
                label="Email"
                type="email"
                inputMode="email"
                autoComplete="off"
                spellCheck={false}
                maxLength={320}
                {...checked("email", rule("email"))}
                error={errors.email?.message}
              />
              <Controller
                control={control}
                name="phoneRegion"
                render={({ field }) => (
                  <PhoneFields
                    idPrefix="lead"
                    region={field.value}
                    onRegionChange={(next) => {
                      field.onChange(next);
                      if (getValues("phone").trim()) void trigger("phone");
                    }}
                    regionError={errors.phoneRegion?.message}
                    phone={checked("phone", phoneRule)}
                    phoneError={errors.phone?.message}
                  />
                )}
              />
            </ContactMethodGroup>
            <LeadHints workspaceId={workspaceId} input={hintInput} leadId={lead?.id} />
            <Controller
              control={control}
              name="source"
              render={({ field }) => (
                <SelectField
                  id="lead-source"
                  label="Source"
                  emptyLabel="Not set"
                  options={sources.choicesWith(lead?.source)}
                  value={field.value}
                  onValueChange={field.onChange}
                  onBlur={field.onBlur}
                  ref={field.ref}
                  error={errors.source?.message}
                />
              )}
            />
            {!editing &&
              (owners.me?.role === "REP" ? (
                <p className="m-0 text-sm text-ink-muted">You will own this lead.</p>
              ) : (
                <Controller
                  control={control}
                  name="owner"
                  render={({ field }) => (
                    <ComboboxField
                      id="lead-owner"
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
            <TagPicker workspaceId={workspaceId} idPrefix="lead" draft={tags} />
            <CustomFieldInputs draft={custom} />
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={pending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={pending}>
              {pending ? (editing ? "Saving…" : "Creating…") : editing ? "Save changes" : "Create lead"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
