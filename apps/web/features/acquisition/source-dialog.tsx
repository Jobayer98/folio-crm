"use client";
import { createCaptureSourceInput, updateCaptureSourceInput } from "@folio/contracts/acquisition";
import { useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { usePickList } from "../customization/public";
import { ApiFailure, failureReference, type Schema, useMembers, useWorkspaceId } from "../tenancy/public";
import { acquisitionApi, type CaptureSourceDetail } from "./api";
import { captureFailure } from "./labels";
import { useCaptureCommand } from "./queries";

type Form = { displayName: string; leadSource: string; owner: string };
type Errors = Partial<Record<keyof Form, string>>;
type Command = { create: Schema["CreateCaptureSourceInput"] } | { update: Schema["UpdateCaptureSourceInput"] };

const fieldOf: Record<string, keyof Form> = { displayName: "displayName", leadSource: "leadSource", defaultOwnerMembershipId: "owner" };

/** The active members a source may hand its leads to (BR-ACQ-006), plus the current owner while it is still set. */
function useOwnerOptions(workspaceId: string, current: CaptureSourceDetail["defaultOwner"] | undefined) {
  const members = useMembers(workspaceId);
  const active = (members.data?.pages ?? []).flatMap((page) => page.data).filter((member) => member.status === "ACTIVE");
  const options = active.map((member) => ({ value: member.membershipId, label: member.name }));
  if (current && !options.some((option) => option.value === current.membershipId)) {
    options.push({ value: current.membershipId, label: `${current.name} (deactivated)` });
  }
  return { options, loading: members.isPending };
}

/**
 * Sets up lead capture for a connection, or changes its name, lead source and default owner. Only what changed is
 * sent on an edit.
 */
export function SourceDialog({
  connectionId,
  source,
  open,
  onOpenChange,
  onDone,
}: {
  connectionId: string;
  /** The source being edited; absent to create one. */
  source?: CaptureSourceDetail | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  const initial: Form = { displayName: source?.displayName ?? "", leadSource: source?.leadSource ?? "", owner: source?.defaultOwner?.membershipId ?? "" };
  const [form, setForm] = useState<Form>(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [key, setKey] = useState(() => crypto.randomUUID());
  const owners = useOwnerOptions(workspaceId, source?.defaultOwner);
  const leadSources = usePickList(workspaceId, "LEAD_SOURCE");
  const save = useCaptureCommand(workspaceId, (command: Command) =>
    "update" in command
      ? acquisitionApi.update(workspaceId, source?.id ?? "", command.update)
      : acquisitionApi.create(workspaceId, command.create, key),
  );
  const close = (next: boolean) => {
    if (save.isPending) return;
    onOpenChange(next);
    if (!next) {
      setForm(initial);
      setErrors({});
      setKey(crypto.randomUUID());
      save.reset();
    }
  };
  const fieldErrors = (issues: { path: PropertyKey[]; message: string }[]) => {
    const next: Errors = {};
    for (const issue of issues) {
      const field = fieldOf[String(issue.path[0])];
      if (field && !next[field]) next[field] = issue.message;
    }
    return next;
  };
  const submit = () => {
    const owner = form.owner || null;
    let command: Command;
    if (source) {
      const changes: Record<string, unknown> = {};
      if (form.displayName !== source.displayName) changes.displayName = form.displayName;
      if (form.leadSource !== source.leadSource) changes.leadSource = form.leadSource;
      if (owner !== (source.defaultOwner?.membershipId ?? null)) changes.defaultOwnerMembershipId = owner;
      if (!Object.keys(changes).length) {
        close(false);
        return;
      }
      const parsed = updateCaptureSourceInput.safeParse({ expectedVersion: source.version, ...changes });
      if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
      command = { update: parsed.data };
    } else {
      const parsed = createCaptureSourceInput.safeParse({ connectionId, displayName: form.displayName, leadSource: form.leadSource || undefined, defaultOwnerMembershipId: owner });
      if (!parsed.success) {
        const next = fieldErrors(parsed.error.issues);
        if (next.leadSource) next.leadSource = "Choose where these leads come from.";
        return setErrors(next);
      }
      command = { create: parsed.data };
    }
    setErrors({});
    save.mutate(command, {
      onSuccess: (saved) => {
        onDone(source ? "Lead capture settings saved" : `${saved.displayName} set up. Map the incoming fields next.`);
        close(false);
      },
      onError: (error) => {
        if (error instanceof ApiFailure) {
          const next: Errors = {};
          for (const [name, message] of Object.entries(error.details)) {
            const field = fieldOf[name];
            if (field) next[field] = message;
          }
          setErrors(next);
        }
      },
    });
  };
  const failure = save.error && !(save.error instanceof ApiFailure && Object.keys(save.error.details).some((name) => fieldOf[name])) ? save.error : null;
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        title={source ? "Lead capture settings" : "Set up lead capture"}
        description={source ? undefined : "Each enquiry this webhook receives becomes a lead with these settings. Leads start as New."}
      >
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <FormField
            id="capture-name"
            label="Name"
            required
            value={form.displayName}
            maxLength={200}
            placeholder="Website enquiry form"
            disabled={save.isPending}
            onChange={(event) => setForm({ ...form, displayName: event.target.value })}
            hint="Shown on each lead this source creates."
            error={errors.displayName}
          />
          <SelectField
            id="capture-lead-source"
            label="Lead source"
            required
            value={form.leadSource}
            emptyLabel={source ? undefined : "Choose a lead source"}
            options={leadSources.choicesWith(source?.leadSource)}
            disabled={save.isPending}
            onValueChange={(leadSource) => setForm({ ...form, leadSource })}
            error={errors.leadSource}
          />
          <SelectField
            id="capture-owner"
            label="New leads go to"
            value={form.owner}
            emptyLabel="Nobody (unassigned)"
            options={owners.options}
            disabled={save.isPending || owners.loading}
            onValueChange={(owner) => setForm({ ...form, owner })}
            hint="Owners and Admins can assign unassigned leads later."
            error={errors.owner}
          />
          {failure && <ErrorState message={captureFailure(failure)} requestId={failureReference(failure)} />}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
              {source ? "Save" : "Set up"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
