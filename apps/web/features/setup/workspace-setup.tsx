"use client";
import { createLeadInput } from "@folio/contracts/leads";
import { createPipelineInput, stageTemplate } from "@folio/contracts/sales";
import { createInvitationInput, invitationRoles } from "@folio/contracts/tenancy";
import { Check } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { SubmitButton } from "../../components/shared/submit-button";
import { Input } from "../../components/ui/input";
import { AuthLayout, SetupSteps } from "../auth/public";
import { ApiFailure, failureMessage, request, roleLabel } from "../tenancy/public";

type Workspace = { id: string; name: string };
type Done = { stages: number; invited: number; lead: string | null };
type Step = "pipeline" | "invite" | "lead" | "ready";

/**
 * The optional steps after a first workspace is created: sales stages, invitations and one lead. Each step is an
 * ordinary create request the API authorizes and validates, and each can be skipped; what is skipped stays available
 * on the Home page. Progress lives in this page only: after a reload the workspace opens without the remaining steps.
 */
export function WorkspaceSetup({ workspace }: { workspace: Workspace }) {
  const [step, setStep] = useState<Step>("pipeline");
  const [done, setDone] = useState<Done>({ stages: 0, invited: 0, lead: null });
  const api = `/api/v1/workspaces/${workspace.id}`;

  if (step === "pipeline")
    return (
      <PipelineStep
        api={api}
        onDone={(stages) => {
          setDone((previous) => ({ ...previous, stages }));
          setStep("invite");
        }}
      />
    );
  if (step === "invite")
    return (
      <InviteStep
        api={api}
        onDone={(invited) => {
          setDone((previous) => ({ ...previous, invited }));
          setStep("lead");
        }}
      />
    );
  if (step === "lead")
    return (
      <LeadStep
        api={api}
        onDone={(lead) => {
          setDone((previous) => ({ ...previous, lead }));
          setStep("ready");
        }}
      />
    );
  const rows = [
    ["Workspace", "Created"],
    ["Sales stages", done.stages ? `${done.stages} stages` : "Not set up yet"],
    ["Invitations", done.invited ? `${done.invited} sent` : "None sent"],
    ["First lead", done.lead ?? "Not added"],
  ];
  return (
    <AuthLayout wide>
      <div className="auth-status--success">
        <span className="auth-status-icon" aria-hidden="true">
          <Check />
        </span>
      </div>
      <Heading intro="Anything you skipped waits for you on your Home page.">{workspace.name} is ready</Heading>
      <dl className="my-6 grid gap-0 text-sm">
        {rows.map(([term, value]) => (
          <div key={term} className="flex justify-between gap-4 border-0 border-b border-solid border-border-subtle py-3">
            <dt>{term}</dt>
            <dd className="m-0 min-w-0 text-right text-ink-muted">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="auth-actions">
        <Link className="primary-action" href={`/w/${workspace.id}`}>
          Open your workspace
        </Link>
      </div>
    </AuthLayout>
  );
}

/** The step's heading takes focus, so keyboard and screen reader users follow from one step to the next. */
function Heading({ children, intro }: { children: ReactNode; intro: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <header className="auth-header">
      <h1 ref={heading} tabIndex={-1}>
        {children}
      </h1>
      <p className="auth-intro">{intro}</p>
    </header>
  );
}

/** One request at a time; the failure stays on screen with what was typed. */
function useSend() {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const busy = useRef(false);
  const send = async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setFailure(null);
    try {
      await work();
    } catch (error) {
      setFailure(error);
      busy.current = false;
      setPending(false);
    }
  };
  return { pending, failure, send };
}

function Failure({ error }: { error: unknown }) {
  if (!error) return null;
  return <ErrorState message={failureMessage(error)} requestId={error instanceof ApiFailure ? error.requestId : undefined} />;
}

function Skip({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled: boolean }) {
  return (
    <button type="button" className="auth-link-button justify-self-center" onClick={onClick} disabled={disabled}>
      {children}
    </button>
  );
}

function PipelineStep({ api, onDone }: { api: string; onDone: (stages: number) => void }) {
  const [name, setName] = useState("Sales pipeline");
  const [stages, setStages] = useState(() => stageTemplate.map((stage) => ({ ...stage, key: stage.name })));
  const [errors, setErrors] = useState<{ name?: string; stages?: string }>({});
  const { pending, failure, send } = useSend();
  const open = stages.filter((stage) => stage.category === "OPEN").length;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const input = createPipelineInput.safeParse({
      name,
      stages: stages.map(({ name, category, probability }) => ({ name, category, probability })),
    });
    if (!input.success) {
      const issue = input.error.issues[0];
      setErrors(issue?.path[0] === "name" ? { name: issue.message } : { stages: issue?.message ?? "Check the stages." });
      return;
    }
    setErrors({});
    void send(async () => {
      await request(`${api}/pipelines`, { method: "POST", body: input.data });
      onDone(input.data.stages.length);
    });
  };

  return (
    <AuthLayout wide>
      <SetupSteps step={2} label="sales stages" />
      <Heading intro="A deal moves through these stages. Rename them to match your words. You can change them later.">
        How do you sell?
      </Heading>
      <form noValidate onSubmit={submit}>
        <Failure error={failure} />
        <FormField
          id="pipeline-name"
          label="Pipeline name"
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
          error={errors.name}
        />
        <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
          <legend className="label-required mb-2 p-0 text-sm font-bold">Stages and chance of winning</legend>
          {stages.map((stage, index) => (
            <div key={stage.key} className="grid grid-cols-[minmax(0,1fr)_3rem_4.5rem] items-center gap-2">
              <Input
                aria-label={`Stage ${index + 1} name`}
                value={stage.name}
                onChange={(event) =>
                  setStages(stages.map((s) => (s.key === stage.key ? { ...s, name: event.target.value } : s)))
                }
              />
              <span className="text-right text-sm text-ink-muted">{stage.probability}%</span>
              {stage.category === "OPEN" && open > 1 ? (
                <button
                  type="button"
                  className="auth-link-button text-sm"
                  aria-label={`Remove stage ${stage.name}`}
                  onClick={() => setStages(stages.filter((s) => s.key !== stage.key))}
                >
                  Remove
                </button>
              ) : (
                <span />
              )}
            </div>
          ))}
          {errors.stages && (
            <span role="alert" className="text-sm text-danger">
              {errors.stages}
            </span>
          )}
        </fieldset>
        <SubmitButton pending={pending} pendingLabel="Saving stages…">
          Use these stages
        </SubmitButton>
        <Skip onClick={() => onDone(0)} disabled={pending}>
          Set up later
        </Skip>
      </form>
    </AuthLayout>
  );
}

const roleOptions = invitationRoles.map((role) => ({ value: role, label: roleLabel[role] }));
const emptyInvite = () => ({ key: crypto.randomUUID(), email: "", role: "REP", error: "" });

function InviteStep({ api, onDone }: { api: string; onDone: (invited: number) => void }) {
  const [rows, setRows] = useState(() => [emptyInvite(), emptyInvite(), emptyInvite()]);
  // Sent rows leave the form, so pressing the button again after a failure cannot invite anyone twice.
  const [sent, setSent] = useState<string[]>([]);
  const [missing, setMissing] = useState("");
  const { pending, failure, send } = useSend();
  const change = (key: string, value: Partial<ReturnType<typeof emptyInvite>>) =>
    setRows((previous) => previous.map((row) => (row.key === key ? { ...row, ...value } : row)));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const filled = rows.filter((row) => row.email.trim());
    setMissing(filled.length || sent.length ? "" : "Enter an email address, or continue without inviting.");
    const checked = filled.map((row) => ({ row, input: createInvitationInput.safeParse({ email: row.email, role: row.role }) }));
    for (const { row, input } of checked)
      change(row.key, { error: input.success ? "" : (input.error.issues[0]?.message ?? "Check this address.") });
    if ((!filled.length && !sent.length) || checked.some(({ input }) => !input.success)) return;
    void send(async () => {
      let count = sent.length;
      for (const { row, input } of checked) {
        await request(`${api}/invitations`, { method: "POST", body: input.data });
        count += 1;
        setSent((previous) => [...previous, row.email.trim()]);
        setRows((previous) => previous.filter((r) => r.key !== row.key));
      }
      onDone(count);
    });
  };

  return (
    <AuthLayout wide>
      <SetupSteps step={3} label="your team" />
      <Heading intro="Each person gets an email with a link that works for 7 days.">Who sells with you?</Heading>
      <form noValidate onSubmit={submit}>
        <Failure error={failure} />
        {sent.length > 0 && <p role="status">Invited: {sent.join(", ")}</p>}
        {rows.map((row, index) => (
          <div key={row.key} className="grid items-start gap-2 sm:grid-cols-[minmax(0,1fr)_8rem]">
            <FormField
              id={`invite-${row.key}`}
              label={`Email ${index + 1}`}
              type="email"
              autoCapitalize="none"
              placeholder="name@company.com"
              value={row.email}
              onChange={(event) => change(row.key, { email: event.target.value })}
              error={row.error || undefined}
            />
            <SelectField
              id={`role-${row.key}`}
              label={`Role ${index + 1}`}
              value={row.role}
              onValueChange={(role) => change(row.key, { role })}
              options={roleOptions}
            />
          </div>
        ))}
        {missing && (
          <span role="alert" className="text-sm text-danger">
            {missing}
          </span>
        )}
        <p className="auth-note">Admins manage members and settings. Managers follow their team’s deals. Reps work on sales.</p>
        <SubmitButton pending={pending} pendingLabel="Sending…">
          Send invitations
        </SubmitButton>
        <Skip onClick={() => onDone(sent.length)} disabled={pending}>
          {sent.length ? "Continue" : "I’m working alone for now"}
        </Skip>
      </form>
    </AuthLayout>
  );
}

const leadFieldNames = ["firstName", "lastName", "companyName", "email", "phone"] as const;

function LeadStep({ api, onDone }: { api: string; onDone: (lead: string | null) => void }) {
  const [values, setValues] = useState({ firstName: "", lastName: "", companyName: "", email: "", phone: "" });
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const { pending, failure, send } = useSend();
  const field = (name: (typeof leadFieldNames)[number]) => ({
    id: `lead-${name}`,
    value: values[name],
    onChange: (event: { target: { value: string } }) => setValues({ ...values, [name]: event.target.value }),
    error: errors[name],
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const input = createLeadInput.safeParse(
      Object.fromEntries(Object.entries(values).filter(([, value]) => value.trim())),
    );
    if (!input.success) {
      const found: Partial<Record<string, string>> = {};
      for (const issue of input.error.issues)
        found[String(issue.path[0])] ??= issue.path[0] === "lastName" && !values.lastName.trim() ? "Enter a last name." : issue.message;
      setErrors(found);
      return;
    }
    setErrors({});
    void send(async () => {
      await request(`${api}/leads`, { method: "POST", body: input.data });
      onDone([values.firstName, values.lastName].join(" ").trim());
    });
  };
  const contactError = errors.emailOrPhone;

  return (
    <AuthLayout wide>
      <SetupSteps step={4} label="first lead" />
      <Heading intro="Add one real person. You will see how Folio keeps track of them.">Who might buy from you next?</Heading>
      <form noValidate onSubmit={submit}>
        <Failure error={failure} />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="First name" autoComplete="off" {...field("firstName")} />
          <FormField label="Last name" autoComplete="off" required {...field("lastName")} />
        </div>
        <FormField label="Company" autoComplete="off" {...field("companyName")} />
        <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0">
          <legend className="label-required mb-2 p-0 text-sm font-bold">Email or phone</legend>
          <FormField label="Email" type="email" autoComplete="off" {...field("email")} />
          <FormField label="Phone" type="tel" autoComplete="off" {...field("phone")} />
          {contactError && (
            <span role="alert" className="text-sm text-danger">
              {contactError}
            </span>
          )}
        </fieldset>
        <SubmitButton pending={pending} pendingLabel="Adding lead…">
          Add lead
        </SubmitButton>
        <Skip onClick={() => onDone(null)} disabled={pending}>
          Skip
        </Skip>
      </form>
    </AuthLayout>
  );
}
