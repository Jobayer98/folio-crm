"use client";
import { createCaptureSourceInput, updateCaptureSourceInput } from "@folio/contracts/acquisition";
import { createCaptureFormInput } from "@folio/contracts/capture-forms";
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
type Command =
  | { create: Schema["CreateCaptureSourceInput"] }
  | { createForm: Schema["CreateCaptureFormInput"] }
  | { update: Schema["UpdateCaptureSourceInput"] };
/** What both a connection's source and a web form have; both change through the source's own endpoint. */
type Source = Pick<CaptureSourceDetail, "id" | "displayName" | "leadSource" | "ownerSetting" | "defaultOwner" | "version">;
type Saved = Pick<CaptureSourceDetail, "id" | "displayName">;

/** The choice that leaves the owner to the workspace's lead routing rules. */
const BY_ROUTING = "ROUTING";
const fieldOf: Record<string, keyof Form> = { displayName: "displayName", leadSource: "leadSource", defaultOwnerMembershipId: "owner" };

/** The active members a source may hand its leads to (BR-ACQ-006), plus the current owner while it is still set. */
function useOwnerOptions(workspaceId: string, current: CaptureSourceDetail["defaultOwner"] | undefined) {
  const members = useMembers(workspaceId);
  const active = (members.data?.pages ?? []).flatMap((page) => page.data).filter((member) => member.status === "ACTIVE");
  const options = [{ value: BY_ROUTING, label: "Routing rules" }, ...active.map((member) => ({ value: member.membershipId, label: member.name }))];
  if (current && !options.some((option) => option.value === current.membershipId)) {
    options.push({ value: current.membershipId, label: `${current.name} (deactivated)` });
  }
  return { options, loading: members.isPending };
}

/**
 * Sets up lead capture for a connection or creates a web form, or changes either's name, lead source and default owner.
 * Only what changed is sent on an edit.
 */
export function SourceDialog({
  connectionId,
  source,
  open,
  onOpenChange,
  onCreated,
  onDone,
}: {
  /** The connection to set up; absent for a web form. */
  connectionId?: string | undefined;
  /** The source being edited; absent to create one. */
  source?: Source | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: ((source: Saved) => void) | undefined;
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  const initial: Form = { displayName: source?.displayName ?? "", leadSource: source?.leadSource ?? "", owner: source?.ownerSetting === BY_ROUTING ? BY_ROUTING : (source?.defaultOwner?.membershipId ?? "") };
  const [form, setForm] = useState<Form>(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [key, setKey] = useState(() => crypto.randomUUID());
  const owners = useOwnerOptions(workspaceId, source?.defaultOwner);
  const leadSources = usePickList(workspaceId, "LEAD_SOURCE");
  const save = useCaptureCommand(workspaceId, (command: Command): Promise<Saved> => {
    if ("update" in command) return acquisitionApi.update(workspaceId, source?.id ?? "", command.update);
    return "create" in command ? acquisitionApi.create(workspaceId, command.create, key) : acquisitionApi.createForm(workspaceId, command.createForm, key);
  });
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
    const owner = form.owner === BY_ROUTING ? { ownerSetting: "ROUTING" } : { ownerSetting: "MEMBER", defaultOwnerMembershipId: form.owner || null };
    let command: Command;
    if (source) {
      const changes: Record<string, unknown> = {};
      if (form.displayName !== source.displayName) changes.displayName = form.displayName;
      if (form.leadSource !== source.leadSource) changes.leadSource = form.leadSource;
      if (form.owner !== initial.owner) Object.assign(changes, owner);
      if (!Object.keys(changes).length) {
        close(false);
        return;
      }
      const parsed = updateCaptureSourceInput.safeParse({ expectedVersion: source.version, ...changes });
      if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
      command = { update: parsed.data };
    } else {
      const values = { displayName: form.displayName, leadSource: form.leadSource || undefined, ...owner };
      const connection = connectionId === undefined ? undefined : createCaptureSourceInput.safeParse({ ...values, connectionId });
      const parsed = connection ?? createCaptureFormInput.safeParse(values);
      if (!parsed.success) {
        const next = fieldErrors(parsed.error.issues);
        if (next.leadSource) next.leadSource = "Choose where these leads come from.";
        return setErrors(next);
      }
      command = connection?.success ? { create: connection.data } : { createForm: parsed.data };
    }
    setErrors({});
    save.mutate(command, {
      onSuccess: (saved) => {
        onDone(source ? "Lead capture settings saved" : connectionId ? `${saved.displayName} set up. Map the incoming fields next.` : `${saved.displayName} created`);
        close(false);
        if (!source) onCreated?.(saved);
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
        title={source ? (connectionId ? "Lead capture settings" : "Form settings") : connectionId ? "Set up lead capture" : "New form"}
        description={
          source
            ? undefined
            : connectionId
              ? "Each enquiry this webhook receives becomes a lead with these settings. Leads start as New."
              : "Folio hosts the form; you link to it or show it on your website. Each submission becomes a lead with these settings."
        }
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
            maxLength={100}
            placeholder={connectionId ? "Website enquiry form" : "Request a quote"}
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
            hint={form.owner === BY_ROUTING ? "Set the rules under Settings, Automation, Lead routing." : "Owners and Admins can assign unassigned leads later."}
            error={errors.owner}
          />
          {failure && <ErrorState message={captureFailure(failure)} requestId={failureReference(failure)} />}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
              {source ? "Save" : connectionId ? "Set up" : "Create form"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
