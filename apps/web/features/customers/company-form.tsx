"use client";
import { Textarea } from "../../components/ui/textarea";
import { companyFieldRules, createCompanyInput, updateCompanyInput } from "@folio/contracts/customers";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { ComboboxField } from "../../components/shared/combobox-field";
import { afterGesture } from "../../lib/after-gesture";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { CustomFieldInputs, TagPicker, useCustomFieldDraft, usePickList, useTagDraft } from "../customization/public";
import { ApiFailure, failureMessage, useWorkspaceSettings } from "../tenancy/public";
import { companiesApi, type Company, type CreateCompanyBody, type UpdateCompanyBody } from "./api";
import { CompanyHints, companyHintInput } from "./duplicate-hints";
import { useOwnerOptions } from "./owners";
import { PhoneFields, checkPhone } from "./phone-fields";
import { useCompanyCommand } from "./queries";

interface Values {
  name: string;
  domain: string;
  website: string;
  industry: string;
  lifecycleStage: string;
  phone: string;
  phoneRegion: string;
  address: string;
  owner: string;
}
const fields = ["name", "domain", "website", "industry", "lifecycleStage", "phone", "phoneRegion", "address", "owner"] as const;
type Field = (typeof fields)[number];
type RuleField = keyof typeof companyFieldRules;
const UNASSIGNED = "unassigned";
const SELF = "";

const fromCompany = (company: Company | undefined, region: string): Values => ({
  name: company?.name ?? "",
  domain: company?.domain ?? "",
  website: company?.website ?? "",
  industry: company?.industry ?? "",
  lifecycleStage: company?.lifecycleStage ?? "",
  phone: company?.phone ?? "",
  phoneRegion: region,
  address: company?.address ?? "",
  owner: SELF,
});

/** One field's rule from the shared contract, as a react-hook-form validator: true, or the first message. */
const rule = (field: RuleField) => (value: string) => {
  const result = companyFieldRules[field].safeParse(value);
  return result.success || (result.error.issues[0]?.message ?? "Check this field.");
};

/**
 * Create and edit form: a 40rem form dialog from 768 px, full page below it. Name is the only required field
 * (BR-CUS-010) and is marked; every field is checked against the shared contract rules when the user leaves it and
 * again on submit; the server's field errors land on the same fields. Input is kept on failure and success is reported
 * only after the server confirms. Editing never changes the owner: that is Reassign.
 */
export function CompanyFormDialog({
  workspaceId,
  company,
  open,
  onOpenChange,
  onSaved,
  onMerge,
}: {
  workspaceId: string;
  company?: Company | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (company: Company, created: boolean) => void;
  /** When editing and the viewer may merge: offer "Merge…" on each look-alike; the form's edits are dropped. */
  onMerge?: ((otherId: string) => void) | undefined;
}) {
  const settings = useWorkspaceSettings(workspaceId);
  const owners = useOwnerOptions(workspaceId);
  const stages = usePickList(workspaceId, "LIFECYCLE_STAGE");
  const defaultRegion = settings.data?.defaultPhoneRegion ?? "";
  const editing = Boolean(company);
  const [failure, setFailure] = useState<unknown>(null);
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
    watch,
    formState: { errors, dirtyFields },
  } = useForm<Values>({ defaultValues: fromCompany(company, defaultRegion) });
  const custom = useCustomFieldDraft(workspaceId, "COMPANY", company?.customFields, "company");
  const tags = useTagDraft(company?.tagIds);

  // Opening, or another version of the company, starts clean. The workspace's default region can arrive after the
  // dialog opened: it then fills in an untouched region only, so nothing typed or reported is lost.
  const opened = useRef(false);
  const shown = useRef<Company | undefined>(undefined);
  useEffect(() => {
    if (!open) {
      opened.current = false;
      return;
    }
    if (opened.current && shown.current === company) {
      if (!getFieldState("phoneRegion").isDirty) setValue("phoneRegion", defaultRegion);
      return;
    }
    opened.current = true;
    shown.current = company;
    reset(fromCompany(company, defaultRegion));
    custom.reset();
    tags.reset();
    setFailure(null);
  }, [open, company, defaultRegion, reset, getFieldState, setValue, custom.reset, tags.reset]);

  const save = useCompanyCommand(
    workspaceId,
    (command: { kind: "create"; body: CreateCompanyBody } | { kind: "update"; id: string; body: UpdateCompanyBody }) =>
      command.kind === "update"
        ? companiesApi.update(workspaceId, command.id, command.body)
        : companiesApi.create(workspaceId, command.body),
  );

  const nameLength = Array.from(watch("name") ?? "").length;
  const addressLength = Array.from(watch("address") ?? "").length;
  // Similar companies by name or domain while the dialog is open; the edited company is excluded.
  const hintInput = open ? companyHintInput(watch("name") ?? "", watch("domain") ?? "", company?.id) : null;
  const fail = (field: Field, message: string, focus: boolean) => setError(field, { message }, { shouldFocus: focus });
  // A field is checked when the user leaves it, but only after the tap or click that moved focus has finished, so an
  // error message never moves the control being pressed (afterGesture). Once shown, an error updates as the user types.
  const checked = (field: Field, validate: (value: string) => true | string) =>
    register(field, {
      validate,
      onBlur: () => afterGesture(() => void trigger(field)),
      onChange: () => {
        if (errors[field]) void trigger(field);
      },
    });
  const phoneRule = (value: string) => checkPhone(value, getValues("phoneRegion"), company?.phone);

  const submit = handleSubmit((values) => {
    setFailure(null);
    const extra = custom.body(company ? "update" : "create");
    if (!extra.ok) return;
    const phone = values.phone.trim();
    // The fields both bodies share; an emptied optional field is sent as null when editing, omitted when creating.
    const changes: Omit<UpdateCompanyBody, "expectedVersion"> = {};
    if (extra.customFields) changes.customFields = extra.customFields;
    Object.assign(changes, tags.body(company ? "update" : "create"));
    if (!company || dirtyFields.name) changes.name = values.name;
    for (const field of ["domain", "website", "industry", "address"] as const) {
      if (company && !dirtyFields[field]) continue;
      const value = values[field];
      if (value.trim()) changes[field] = value;
      else if (company) changes[field] = null;
    }
    if (!company || dirtyFields.lifecycleStage) {
      if (values.lifecycleStage) changes.lifecycleStage = values.lifecycleStage;
      else if (company) changes.lifecycleStage = null;
    }
    if (!company || dirtyFields.phone || dirtyFields.phoneRegion) {
      if (phone) changes.phone = phone;
      else if (company) changes.phone = null;
      if (phone && !phone.startsWith("+") && values.phoneRegion) changes.phoneRegion = values.phoneRegion;
    }
    const command = company
      ? ({ kind: "update", id: company.id, body: { ...changes, expectedVersion: company.version } } as const)
      : ({
          kind: "create",
          body: {
            ...changes,
            name: values.name,
            ...(owners.me?.role !== "REP" && values.owner !== SELF
              ? { ownerMembershipId: values.owner === UNASSIGNED ? null : values.owner }
              : {}),
          },
        } as const);
    const parsed =
      command.kind === "update" ? updateCompanyInput.safeParse(command.body) : createCompanyInput.safeParse(command.body);
    if (!parsed.success) {
      // Field rules already passed, so only the "nothing changed" rule can fail here: close without a request.
      if (parsed.error.issues.every((issue) => issue.path[0] === "body")) return onOpenChange(false);
      parsed.error.issues.forEach((issue, index) => {
        const field = fields.find((f) => f === issue.path[0] || (f === "owner" && issue.path[0] === "ownerMembershipId"));
        if (field) fail(field, issue.message, index === 0);
      });
      return;
    }
    // Send the raw values: the server applies the same normalization (trimming, lowercase domain, E.164).
    save.mutate(command, {
      onSuccess: (saved) => {
        if (!saved) return;
        onOpenChange(false);
        onSaved(saved, !company);
      },
      onError: (error) => {
        setFailure(error);
        if (error instanceof ApiFailure) {
          for (const [field, message] of Object.entries(error.details)) {
            const known = fields.find((f) => f === field || (f === "owner" && field === "ownerMembershipId"));
            if (known) fail(known, message, false);
          }
          custom.showServerErrors(error.details);
          tags.showServerErrors(error.details);
        }
      },
    });
  },
  // A built-in field failed first: report the custom fields' problems with it, not on a later attempt.
  () => {
    custom.body(company ? "update" : "create", false);
  });

  const ownerChoices = [
    { value: SELF, label: "Me" },
    ...owners.options.filter((o) => o.value !== owners.me?.membershipId),
    ...(owners.canUnassign ? [{ value: UNASSIGNED, label: "Unassigned" }] : []),
  ];
  const pending = save.isPending;
  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent
        title={editing ? "Edit company" : "New company"}
        unsaved={Object.keys(dirtyFields).length > 0 || custom.dirty || tags.dirty}
        description="Fields marked * are required."
        className="w-[min(40rem,calc(100vw-2rem))] max-md:inset-0 max-md:h-svh max-md:max-h-none max-md:w-full max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none"
      >
        <form noValidate onSubmit={submit} className="grid gap-5" aria-label={editing ? "Edit company" : "New company"}>
          {failure !== null && (
            <ErrorState
              tone={failure instanceof ApiFailure && failure.status === 409 ? "warning" : "danger"}
              message={
                failure instanceof ApiFailure && failure.code === "VERSION_CONFLICT"
                  ? "Someone else changed this company. Your changes were not saved. Close this form to see the latest version."
                  : failureMessage(failure)
              }
              requestId={failure instanceof ApiFailure ? failure.requestId : undefined}
            />
          )}
          <fieldset disabled={pending} className="m-0 grid min-w-0 gap-5 border-0 p-0">
            <FormField
              id="company-name"
              label="Name"
              required
              autoComplete="organization"
              maxLength={400}
              hint={nameLength > 180 ? `${nameLength} of 200 characters` : undefined}
              {...checked("name", rule("name"))}
              error={errors.name?.message}
            />
            <div className="grid gap-5 md:grid-cols-2">
              <FormField
                id="company-domain"
                label="Domain"
                placeholder="example.com"
                autoComplete="off"
                spellCheck={false}
                hint="Without https:// or a path."
                {...checked("domain", rule("domain"))}
                error={errors.domain?.message}
              />
              <FormField
                id="company-website"
                label="Website"
                type="url"
                inputMode="url"
                placeholder="https://example.com"
                spellCheck={false}
                hint="Starts with http:// or https://."
                {...checked("website", rule("website"))}
                error={errors.website?.message}
              />
            </div>
            <CompanyHints workspaceId={workspaceId} input={hintInput} onMerge={company ? onMerge : undefined} />
            <FormField
              id="company-industry"
              label="Industry"
              maxLength={200}
              hint="Up to 100 characters."
              {...checked("industry", rule("industry"))}
              error={errors.industry?.message}
            />
            <Controller
              control={control}
              name="lifecycleStage"
              render={({ field }) => (
                <SelectField
                  id="company-lifecycle-stage"
                  label="Lifecycle stage"
                  emptyLabel="Not set"
                  options={stages.choicesWith(company?.lifecycleStage)}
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
              name="phoneRegion"
              render={({ field }) => (
                <PhoneFields
                  idPrefix="company"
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
            <div className="grid gap-2">
              <label htmlFor="company-address" className="text-meta font-medium text-ink">
                Address
              </label>
              <Textarea
                id="company-address"
                rows={3}
                aria-invalid={Boolean(errors.address)}
                aria-describedby={errors.address ? "company-address-error" : "company-address-hint"}
                className="min-h-24"
                {...checked("address", rule("address"))}
              />
              {errors.address ? (
                <span role="alert" id="company-address-error" className="text-sm text-danger">
                  {errors.address.message}
                </span>
              ) : (
                <span id="company-address-hint" className="text-sm text-ink-muted">
                  {addressLength > 450 ? `${addressLength} of 500 characters` : "Up to 500 characters. Line breaks are kept."}
                </span>
              )}
            </div>
            {!editing &&
              (owners.me?.role === "REP" ? (
                <p className="m-0 text-sm text-ink-muted">You will own this company.</p>
              ) : (
                <Controller
                  control={control}
                  name="owner"
                  render={({ field }) => (
                    <ComboboxField
                      id="company-owner"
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
            <TagPicker workspaceId={workspaceId} idPrefix="company" draft={tags} />
            <CustomFieldInputs draft={custom} />
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={pending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={pending}>
              {pending ? (editing ? "Saving…" : "Creating…") : editing ? "Save changes" : "Create company"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
