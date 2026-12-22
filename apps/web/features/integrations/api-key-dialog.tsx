"use client";
import { type ApiKeyPermission, apiKeyLifetimes, createApiKeyInput } from "@folio/contracts/integrations";
import { useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { failureMessage, failureReference, useWorkspaceId } from "../tenancy/public";
import { integrationsApi, type ApiKeyCreated } from "./api";
import { CopyField } from "../../components/shared/copy-field";
import { useIntegrationsCommand } from "./queries";

const recordTypes = [
  { code: "leads", label: "Leads" },
  { code: "contacts", label: "Contacts" },
  { code: "companies", label: "Companies" },
] as const;
const verbs = [
  { code: "create", label: "Create" },
  { code: "read", label: "Read" },
  { code: "update", label: "Update" },
] as const;

const lifetimeLabel: Record<number, string> = { 30: "30 days", 90: "90 days", 180: "180 days", 365: "1 year" };

/** New API key: a name, what it may do and until when; then the whole key, once. */
export function CreateApiKeyDialog({ onClose, onDone }: { onClose: () => void; onDone: (message: string) => void }) {
  const workspaceId = useWorkspaceId();
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<ReadonlySet<ApiKeyPermission>>(new Set(["leads.create"]));
  const [days, setDays] = useState("90");
  const [errors, setErrors] = useState<{ name?: string | undefined; ceiling?: string | undefined }>({});
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [created, setCreated] = useState<ApiKeyCreated | null>(null);
  const [stored, setStored] = useState(false);
  const save = useIntegrationsCommand(workspaceId, (body: Parameters<typeof integrationsApi.createApiKey>[1]) =>
    integrationsApi.createApiKey(workspaceId, body, idempotencyKey),
  );
  const locked = save.isPending || (created?.secret != null && !stored);

  function toggle(permission: ApiKeyPermission, on: boolean) {
    setErrors((current) => ({ ...current, ceiling: undefined }));
    setChosen((current) => {
      const next = new Set(current);
      if (on) next.add(permission);
      else next.delete(permission);
      const [type, verb] = permission.split(".");
      // A tool finds a record before it changes it, and the answer to a change is the record.
      if (on && verb === "update") next.add(`${type}.read` as ApiKeyPermission);
      if (!next.has("leads.create") && !next.has("leads.update")) next.delete("leads.assign");
      return next;
    });
  }

  const readsRecords = [...chosen].some((permission) => permission.endsWith(".read") || permission.endsWith(".update"));
  const close = () => {
    if (locked) return;
    if (created) onDone(`${created.key.name} created`);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        title={created ? "Store this key now" : "New API key"}
        description={
          created
            ? "It is shown only once. If you lose it, create a new key."
            : "Give the key only what the tool needs. You can revoke it at any time."
        }
        onEscapeKeyDown={(event) => locked && event.preventDefault()}
        onPointerDownOutside={(event) => locked && event.preventDefault()}
      >
        {created ? (
          <div className="grid gap-5">
            {created.secret ? (
              <>
                <CopyField id="api-key-secret" label="API key" value={created.secret} hint="Your tool sends it as: Authorization: Bearer, then the key." />
                <label htmlFor="api-key-stored" className="flex items-center gap-2 text-sm text-ink">
                  <Checkbox id="api-key-stored" checked={stored} onCheckedChange={(value) => setStored(value === true)} />
                  I have stored the key somewhere safe
                </label>
              </>
            ) : (
              <p role="alert" className="m-0 text-sm text-ink">
                {created.key.name} was created, but the answer with the key was lost. Revoke it and create a new one.
              </p>
            )}
            <DialogFooter>
              <Button variant="primary" disabled={locked} onClick={close}>
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form
            noValidate
            className="grid gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              const parsed = createApiKeyInput.safeParse({
                name,
                ceiling: [...chosen],
                visibility: readsRecords ? "WORKSPACE" : "NONE",
                expiresInDays: Number(days),
              });
              if (!parsed.success) {
                const first = (field: string) => parsed.error.issues.find((issue) => issue.path[0] === field)?.message;
                setErrors({ name: first("name"), ceiling: first("ceiling") });
                return;
              }
              setErrors({});
              save.mutate(parsed.data, { onSuccess: setCreated });
            }}
          >
            <FormField
              id="api-key-name"
              label="Name"
              required
              value={name}
              maxLength={200}
              placeholder="Booking system"
              disabled={save.isPending}
              onChange={(event) => {
                setName(event.target.value);
                setErrors((current) => ({ ...current, name: undefined }));
              }}
              hint="The tool that will use it. Changes made with the key show this name."
              error={errors.name}
            />
            <fieldset
              disabled={save.isPending}
              aria-describedby={errors.ceiling ? "api-key-may-error" : "api-key-may-hint"}
              className="m-0 grid min-w-0 gap-2 border-0 p-0"
            >
              <legend className="label-required mb-1.5 p-0 text-meta font-medium text-ink">May</legend>
              <div className="grid divide-y divide-border-subtle rounded-control border border-border-subtle">
                {recordTypes.map((type) => (
                  <div key={type.code} className="flex flex-wrap items-center gap-x-5 gap-y-2 px-3 py-2.5">
                    <span className="w-24 text-sm font-medium text-ink max-md:w-full">{type.label}</span>
                    {verbs.map((verb) => {
                      const permission = `${type.code}.${verb.code}` as const;
                      return (
                        <Choice
                          key={permission}
                          id={`api-key-${type.code}-${verb.code}`}
                          label={verb.label}
                          spoken={`${verb.label} ${type.code}`}
                          checked={chosen.has(permission)}
                          // Updating includes reading.
                          disabled={save.isPending || (verb.code === "read" && chosen.has(`${type.code}.update`))}
                          onChange={(on) => toggle(permission, on)}
                        />
                      );
                    })}
                  </div>
                ))}
              </div>
              <Choice
                id="api-key-leads-assign"
                label="Give leads to a member"
                checked={chosen.has("leads.assign")}
                disabled={save.isPending || (!chosen.has("leads.create") && !chosen.has("leads.update"))}
                onChange={(on) => toggle("leads.assign", on)}
              />
              {errors.ceiling ? (
                <span role="alert" id="api-key-may-error" className="text-meta text-danger">
                  {errors.ceiling}
                </span>
              ) : (
                <span id="api-key-may-hint" className="text-meta text-ink-subtle">
                  {readsRecords ? "Reading covers every record of that kind in the workspace." : "This key can only create. It cannot see any record."}
                </span>
              )}
            </fieldset>
            <SelectField
              id="api-key-expiry"
              label="Expires after"
              required
              value={days}
              onValueChange={setDays}
              disabled={save.isPending}
              options={apiKeyLifetimes.map((value) => ({ value: String(value), label: lifetimeLabel[value] ?? `${value} days` }))}
            />
            {save.error && <ErrorState message={failureMessage(save.error)} requestId={failureReference(save.error)} />}
            <DialogFooter>
              <DialogClose asChild>
                <Button disabled={save.isPending}>Cancel</Button>
              </DialogClose>
              <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Creating…">
                Create key
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Choice({
  id,
  label,
  spoken,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  /** The full name for screen readers, where the visible label relies on its row. */
  spoken?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="flex items-center gap-2 text-sm text-ink">
      <Checkbox id={id} aria-label={spoken} checked={checked} disabled={disabled} onCheckedChange={(value) => onChange(value === true)} />
      {label}
    </label>
  );
}
