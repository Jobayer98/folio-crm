"use client";
import {
  contactFieldRules,
  contactMethodField,
  contactMethodMessage,
  lastNameMessage,
  createContactInput,
  updateContactInput,
} from "@folio/contracts/customers";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { afterGesture } from "../../lib/after-gesture";
import { CustomFieldInputs, TagPicker, useCustomFieldDraft, usePickList, useTagDraft } from "../customization/public";
import { ApiFailure, failureMessage, useWorkspaceSettings } from "../tenancy/public";
import { contactsApi, type Contact, type CreateContactBody, type UpdateContactBody } from "./api";
import { CompanyPicker } from "./company-picker";
import { ContactMethodGroup } from "./contact-method";
import { ContactHints, personHintInput } from "./duplicate-hints";
import { useOwnerOptions } from "./owners";
import { PhoneFields, checkPhone } from "./phone-fields";
import { useContactCommand } from "./queries";

interface Values {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  phoneRegion: string;
  jobTitle: string;
  lifecycleStage: string;
  companyId: string;
  owner: string;
}
const fields = ["firstName", "lastName", "email", "phone", "phoneRegion", "jobTitle", "lifecycleStage", "companyId", "owner"] as const;
type Field = (typeof fields)[number];
type RuleField = keyof typeof contactFieldRules;
const UNASSIGNED = "unassigned";
const SELF = "";
/** Stands for a linked company the viewer cannot see (BR-CUS-020): shown, never sent. */
const RESTRICTED = "restricted";

/** A company chosen up front, such as from the company's own page ("New contact" there pre-selects it). */
export interface CompanyChoice {
  id: string;
  name: string;
}

const fromContact = (contact: Contact | undefined, region: string, company: CompanyChoice | undefined): Values => ({
  firstName: contact?.firstName ?? "",
  lastName: contact?.lastName ?? "",
  email: contact?.email ?? "",
  phone: contact?.phone ?? "",
  phoneRegion: region,
  jobTitle: contact?.jobTitle ?? "",
  lifecycleStage: contact?.lifecycleStage ?? "",
  companyId: contact ? (contact.companyRestricted ? RESTRICTED : (contact.companyId ?? "")) : (company?.id ?? ""),
  owner: SELF,
});

/** One field's rule from the shared contract, as a react-hook-form validator: true, or the first message. */
const rule = (field: RuleField) => (value: string) => {
  const result = contactFieldRules[field].safeParse(value);
  return result.success || (result.error.issues[0]?.message ?? "Check this field.");
};

/** A server field name as a form field. */
const formField = (name: string): Field | undefined =>
  name === "ownerMembershipId" ? "owner" : fields.find((field) => field === name);

/**
 * Create and edit form for contacts: a 40rem form dialog from 768 px, full page below it. A first or last name is
 * required (BR-CUS-011); every field is checked against the shared contract when the user leaves it and again on
 * submit, and the server's field errors, such as an email already in use or an archived company, land on the same
 * fields. Input is kept on failure and success is reported only after the server confirms. Editing never changes the
 * owner: that is Reassign.
 */
export function ContactFormDialog({
  workspaceId,
  contact,
  company,
  open,
  onOpenChange,
  onSaved,
  onMerge,
}: {
  workspaceId: string;
  contact?: Contact | undefined;
  /** Pre-selected company for a new contact. */
  company?: CompanyChoice | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (contact: Contact, created: boolean) => void;
  /** When editing and the viewer may merge: offer "Merge…" on each look-alike; the form's edits are dropped. */
  onMerge?: ((otherId: string) => void) | undefined;
}) {
  const settings = useWorkspaceSettings(workspaceId);
  const owners = useOwnerOptions(workspaceId);
  const stages = usePickList(workspaceId, "LIFECYCLE_STAGE");
  const defaultRegion = settings.data?.defaultPhoneRegion ?? "";
  const editing = Boolean(contact);
  const [failure, setFailure] = useState<unknown>(null);
  // The email-or-phone group's error (it belongs to neither field alone).
  const [methodError, setMethodError] = useState<string>();
  const initialCompanyName = contact
    ? contact.companyRestricted
      ? "Restricted company"
      : (contact.companyName ?? undefined)
    : company?.name;
  const [companyName, setCompanyName] = useState<string | undefined>(initialCompanyName);
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    clearErrors,
    getValues,
    getFieldState,
    setValue,
    trigger,
    formState: { errors, dirtyFields },
  } = useForm<Values>({ defaultValues: fromContact(contact, defaultRegion, company) });
  const custom = useCustomFieldDraft(workspaceId, "CONTACT", contact?.customFields, "contact");
  const tags = useTagDraft(contact?.tagIds);
  // Possible duplicates by email or phone, checked while the dialog is open; the edited contact is excluded.
  const [hintEmail, hintPhone, hintRegion] = useWatch({ control, name: ["email", "phone", "phoneRegion"] });
  const hintInput = open ? personHintInput(hintEmail, hintPhone, hintRegion, contact?.id) : null;

  // Opening, or another version of the contact or preset company, starts clean. The workspace's default region can
  // arrive after the dialog opened: it then fills in an untouched region only, so nothing typed or reported is lost.
  const opened = useRef(false);
  const shown = useRef<{ contact: Contact | undefined; company: CompanyChoice | undefined }>(undefined);
  useEffect(() => {
    if (!open) {
      opened.current = false;
      return;
    }
    if (opened.current && shown.current?.contact === contact && shown.current?.company === company) {
      if (!getFieldState("phoneRegion").isDirty) setValue("phoneRegion", defaultRegion);
      return;
    }
    opened.current = true;
    shown.current = { contact, company };
    reset(fromContact(contact, defaultRegion, company));
    custom.reset();
    tags.reset();
    setCompanyName(initialCompanyName);
    setFailure(null);
    setMethodError(undefined);
  }, [open, contact, defaultRegion, company, reset, initialCompanyName, getFieldState, setValue, custom.reset, tags.reset]);

  const save = useContactCommand(
    workspaceId,
    (command: { kind: "create"; body: CreateContactBody } | { kind: "update"; id: string; body: UpdateContactBody }) =>
      command.kind === "update"
        ? contactsApi.update(workspaceId, command.id, command.body)
        : contactsApi.create(workspaceId, command.body),
  );

  const fail = (field: Field, message: string, focus: boolean) => setError(field, { message }, { shouldFocus: focus });
  // A field is checked when the user leaves it, after the gesture that moved focus has finished; once shown, an error
  // updates as the user types. The email-or-phone rule (one of two) is checked on submit, so tabbing past an empty
  // email never flags it.
  const checked = (field: Field, validate: (value: string) => true | string) =>
    register(field, {
      validate,
      onBlur: () => afterGesture(() => void trigger(field)),
      onChange: () => {
        if (field === "email" || field === "phone") setMethodError(undefined);
        if (errors[field]) void trigger(field);
      },
    });
  const phoneRule = (value: string) => checkPhone(value, getValues("phoneRegion"), contact?.phone);

  const submit = handleSubmit((values) => {
    setFailure(null);
    // A last name, and an email or phone. Older contacts without them are completed when edited.
    if (!values.lastName.trim()) return fail("lastName", lastNameMessage, true);
    if (!values.email.trim() && !values.phone.trim()) {
      setMethodError(contactMethodMessage);
      return document.getElementById("contact-email")?.focus();
    }
    const extra = custom.body(contact ? "update" : "create");
    if (!extra.ok) return;
    const phone = values.phone.trim();
    // The fields both bodies share; an emptied optional field is sent as null when editing, omitted when creating.
    const changes: Omit<UpdateContactBody, "expectedVersion"> = {};
    if (extra.customFields) changes.customFields = extra.customFields;
    Object.assign(changes, tags.body(contact ? "update" : "create"));
    if (!contact || dirtyFields.lastName) changes.lastName = values.lastName;
    for (const field of ["firstName", "email", "jobTitle"] as const) {
      if (contact && !dirtyFields[field]) continue;
      const value = values[field];
      if (value.trim()) changes[field] = value;
      else if (contact) changes[field] = null;
    }
    if (!contact || dirtyFields.phone || dirtyFields.phoneRegion) {
      if (phone) changes.phone = phone;
      else if (contact) changes.phone = null;
      if (phone && !phone.startsWith("+") && values.phoneRegion) changes.phoneRegion = values.phoneRegion;
    }
    if (!contact || dirtyFields.lifecycleStage) {
      if (values.lifecycleStage) changes.lifecycleStage = values.lifecycleStage;
      else if (contact) changes.lifecycleStage = null;
    }
    if ((!contact || dirtyFields.companyId) && values.companyId !== RESTRICTED) {
      if (values.companyId) changes.companyId = values.companyId;
      else if (contact) changes.companyId = null;
    }
    const command = contact
      ? ({ kind: "update", id: contact.id, body: { ...changes, expectedVersion: contact.version } } as const)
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
    const parsed =
      command.kind === "update" ? updateContactInput.safeParse(command.body) : createContactInput.safeParse(command.body);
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
    // Send the raw values: the server applies the same normalization (trimming, E.164).
    save.mutate(command, {
      onSuccess: (saved) => {
        if (!saved) return;
        onOpenChange(false);
        onSaved(saved, !contact);
      },
      onError: (error) => {
        setFailure(error);
        if (error instanceof ApiFailure) {
          for (const [name, message] of Object.entries(error.details)) {
            if (name === contactMethodField) setMethodError(message);
            const field = formField(name);
            if (field) fail(field, message, false);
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
    custom.body(contact ? "update" : "create", false);
  });

  const ownerChoices = [
    { value: SELF, label: "Me" },
    ...owners.options.filter((o) => o.value !== owners.me?.membershipId),
    ...(owners.canUnassign ? [{ value: UNASSIGNED, label: "Unassigned" }] : []),
  ];
  const pending = save.isPending;
  const conflict = failure instanceof ApiFailure && failure.code === "VERSION_CONFLICT";
  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent
        title={editing ? "Edit contact" : "New contact"}
        unsaved={Object.keys(dirtyFields).length > 0 || custom.dirty || tags.dirty}
        description="Fields marked * are required."
        className="w-[min(40rem,calc(100vw-2rem))] max-md:inset-0 max-md:h-svh max-md:max-h-none max-md:w-full max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none"
      >
        <form noValidate onSubmit={submit} className="grid gap-5" aria-label={editing ? "Edit contact" : "New contact"}>
          {failure !== null && (
            <ErrorState
              tone={failure instanceof ApiFailure && failure.status === 409 ? "warning" : "danger"}
              message={
                conflict
                  ? "Someone else changed this contact. Your changes were not saved. Close this form to see the latest version."
                  : failureMessage(failure)
              }
              requestId={failure instanceof ApiFailure ? failure.requestId : undefined}
            />
          )}
          <fieldset disabled={pending} className="m-0 grid min-w-0 gap-5 border-0 p-0">
            <div className="grid gap-5 md:grid-cols-2">
              <FormField
                id="contact-first-name"
                label="First name"
                autoComplete="off"
                maxLength={400}
                {...checked("firstName", rule("firstName"))}
                error={errors.firstName?.message}
              />
              <FormField
                id="contact-last-name"
                label="Last name"
                required
                autoComplete="off"
                maxLength={400}
                {...checked("lastName", rule("lastName"))}
                error={errors.lastName?.message}
              />
            </div>
            <ContactMethodGroup idPrefix="contact" error={methodError}>
              <FormField
                id="contact-email"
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
                    idPrefix="contact"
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
            <ContactHints workspaceId={workspaceId} input={hintInput} onMerge={editing ? onMerge : undefined} />
            <FormField
              id="contact-job-title"
              label="Job title"
              autoComplete="off"
              maxLength={400}
              {...checked("jobTitle", rule("jobTitle"))}
              error={errors.jobTitle?.message}
            />
            <Controller
              control={control}
              name="lifecycleStage"
              render={({ field }) => (
                <SelectField
                  id="contact-lifecycle-stage"
                  label="Lifecycle stage"
                  emptyLabel="Not set"
                  options={stages.choicesWith(contact?.lifecycleStage)}
                  value={field.value}
                  onValueChange={field.onChange}
                  onBlur={field.onBlur}
                  ref={field.ref}
                  error={errors.lifecycleStage?.message}
                />
              )}
            />
            <Controller
              control={control}
              name="companyId"
              render={({ field }) => (
                <CompanyPicker
                  workspaceId={workspaceId}
                  id="contact-company"
                  label="Company"
                  value={field.value}
                  selectedLabel={companyName}
                  onChange={(next, name) => {
                    field.onChange(next);
                    setCompanyName(name || undefined);
                    if (errors.companyId) clearErrors("companyId");
                  }}
                  emptyLabel="No company"
                  hint={
                    field.value === RESTRICTED
                      ? "This contact's company is outside your access. It stays linked unless you choose another."
                      : "Only active companies you can see are listed."
                  }
                  error={errors.companyId?.message}
                />
              )}
            />
            {!editing &&
              (owners.me?.role === "REP" ? (
                <p className="m-0 text-sm text-ink-muted">You will own this contact.</p>
              ) : (
                <Controller
                  control={control}
                  name="owner"
                  render={({ field }) => (
                    <ComboboxField
                      id="contact-owner"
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
            <TagPicker workspaceId={workspaceId} idPrefix="contact" draft={tags} />
            <CustomFieldInputs draft={custom} />
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={pending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={pending}>
              {pending ? (editing ? "Saving…" : "Creating…") : editing ? "Save changes" : "Create contact"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
