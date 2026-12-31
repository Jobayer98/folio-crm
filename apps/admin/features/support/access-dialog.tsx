"use client";
import { accessAnswerDays, accessHours, accessHoursText, accessLimits, accessNever, accessScopeText, accessScopes } from "@folio/contracts/support";
import { CircleAlert, KeyRound, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SelectField, TextArea } from "../../components/fields";
import { Dialog, type MenuEntry, useToast } from "../../components/overlays";
import { Button, Callout, FailureCallout, Icon, KeyValues } from "../../components/ui";
import { useForm } from "../../lib/form";
import { useSession } from "../shell/public";
import { type Scope, useAccessChange } from "./access-data";

interface Subject {
  business: { id: string; name: string; status: "ACTIVE" | "SUSPENDED" | "ERASING" };
  ticket?: { id: string; number: string };
}

/** The menu entry that asks for access to a business, for those who may, and its dialog. */
export function useRequestAccess() {
  const { can } = useSession();
  const [subject, setSubject] = useState<Subject>();
  const entry = (asked: Subject): Exclude<MenuEntry, "separator"> | undefined =>
    // Nobody there can answer once the business is being erased.
    can("support.access") && asked.business.status !== "ERASING" ? { label: "Request support access", icon: KeyRound, onSelect: () => setSubject(asked) } : undefined;
  return { entry, dialog: subject ? <RequestAccessDialog {...subject} close={() => setSubject(undefined)} /> : null };
}

function RequestAccessDialog({ business, ticket, close }: Subject & { close: () => void }) {
  const [pending, setPending] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && close()} title={`Request access to ${business.name}`} description="An Owner of the business reads this and decides. Nothing opens before that." size="lg">
      <RequestForm business={business} close={close} onPending={setPending} {...(ticket && { ticket })} />
    </Dialog>
  );
}

function RequestForm({ business, ticket, close, onPending }: Subject & { close: () => void; onPending: (pending: boolean) => void }) {
  const [scopes, setScopes] = useState<readonly Scope[]>([]);
  const { request } = useAccessChange();
  const toast = useToast();
  const router = useRouter();
  const { errors, failed, pending, onSubmit } = useForm(
    ({ reason = "" }) => ({
      ...(scopes.length === 0 && { scopes: "Choose at least one." }),
      ...(reason.trim().length < accessLimits.reasonMin && { reason: `Write at least ${accessLimits.reasonMin} characters.` }),
    }),
    async ({ hours, reason = "" }) => {
      onPending(true);
      try {
        const chosen = accessHours.find((one) => String(one) === hours) ?? accessHours[0];
        const created = await request({ businessId: business.id, scopes: [...scopes], hours: chosen, reason: reason.trim(), ...(ticket && { ticketId: ticket.id }) });
        toast(`${created.number} sent`, { detail: `The Owners of ${business.name} get it by email.` });
        close();
        router.push(`/support/access/${created.id}`);
      } finally {
        onPending(false);
      }
    },
  );
  return (
    <form method="post" noValidate onSubmit={onSubmit}>
      <div className="modal-body">
        {failed !== undefined && <FailureCallout error={failed} />}
        {ticket && <KeyValues pairs={[["For ticket", ticket.number]]} />}
        <fieldset className="field" disabled={pending} aria-describedby={errors.scopes ? "access-scopes-error" : undefined}>
          <legend className="medium small">
            What do you need to see?
            <span className="req" aria-hidden="true">
              *
            </span>
            <span className="sr-only"> (required)</span>
          </legend>
          <div className="choices">
            {accessScopes.map((scope, index) => (
              <label key={scope} className="check">
                <input
                  type="checkbox"
                  // The first one stands for the group: it gets the focus when nothing is chosen.
                  {...(index === 0 && { name: "scopes" })}
                  aria-invalid={errors.scopes ? true : undefined}
                  checked={scopes.includes(scope)}
                  onChange={({ target }) => setScopes(target.checked ? [...scopes, scope] : scopes.filter((other) => other !== scope))}
                />
                <span>
                  {accessScopeText[scope].name}
                  <span className="sub">{accessScopeText[scope].about}</span>
                </span>
              </label>
            ))}
          </div>
          {errors.scopes && (
            <span className="error-text" id="access-scopes-error">
              <Icon of={CircleAlert} />
              {errors.scopes}
            </span>
          )}
        </fieldset>
        <SelectField label="For how long?" name="hours" defaultValue="4" hint="From the moment an Owner approves. Either side can end it earlier." error={errors.hours} required disabled={pending}>
          {accessHours.map((hours) => (
            <option key={hours} value={hours}>
              {accessHoursText(hours)}
            </option>
          ))}
        </SelectField>
        <TextArea
          label="Why do you need it?"
          name="reason"
          required
          rows={4}
          maxLength={accessLimits.reason}
          readOnly={pending}
          error={errors.reason}
          hint={`${accessLimits.reasonMin} to ${accessLimits.reason} characters. The Owner reads this, with your full name.`}
        />
        <Callout tone="neutral" icon={ShieldCheck}>
          Support access only reads, and never includes {accessNever}. Every part you open is listed for the Owner. Without an answer the request ends after {accessAnswerDays} days.
        </Callout>
      </div>
      <footer className="modal-foot">
        <Button onClick={close} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" pending={pending} pendingLabel="Sending…">
          Send request
        </Button>
      </footer>
    </form>
  );
}
