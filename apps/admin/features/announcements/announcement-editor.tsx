"use client";
import { type OperatorAnnouncementFields, operatorAnnouncementCreate, operatorAnnouncementLimits as limits } from "@folio/contracts/operator-console";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarClock, CircleAlert, Megaphone } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { TextArea, TextField } from "../../components/fields";
import { useLeaveGuard } from "../../components/leave-guard";
import { useToast } from "../../components/overlays";
import { Button, Callout, ErrorState, FailureCallout, Icon, LinkButton, NotFoundState, PageHeader, Panel, State } from "../../components/ui";
import { ApiFailure, type Schema, api, isMissing } from "../../lib/api";
import { number } from "../../lib/format";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { PublishDialog, canEdit } from "./actions";
import { BusinessesChoice, PlansChoice, type Target } from "./audience";
import { type AnnouncementDetail, Banner, businessesText, pathOf, priorities, useAnnouncement, useReach, useRefresh } from "./data";

const parent = { label: "Announcements", href: "/announcements" };

export function NewAnnouncementPage() {
  return (
    <Page title="New announcement" permission="content.manage" parent={parent}>
      <Editor />
    </Page>
  );
}

export function EditAnnouncementPage() {
  const { announcementId } = useParams<{ announcementId: string }>();
  const { can } = useSession();
  const query = useAnnouncement(announcementId, can("content.manage"));
  const [round, setRound] = useState(0);
  // Saved and then published here, the page goes on to the announcement itself and must not turn into a refusal first.
  const [open, setOpen] = useState(false);
  const announcement = query.data;
  return (
    <Page title="Edit announcement" permission="content.manage" parent={announcement ? { label: announcement.title, href: `/announcements/${announcement.id}` } : parent}>
      {announcement && (open || canEdit(announcement)) ? (
        <Editor
          key={round}
          announcement={announcement}
          onSaved={() => setOpen(true)}
          onReload={async () => {
            const { isSuccess } = await query.refetch();
            if (isSuccess) setRound((count) => count + 1);
          }}
        />
      ) : announcement ? (
        <div className="panel">
          <State icon={Megaphone} title={announcement.status === "ARCHIVED" ? "This announcement is archived" : "This announcement is published"} action={<LinkButton href={`/announcements/${announcement.id}`}>Open it</LinkButton>}>
            It can’t be changed any more. To say something else, archive it and write a new one.
          </State>
        </div>
      ) : query.isError ? (
        <div className="panel">
          {isMissing(query.error) ? <NotFoundState what="Announcement" back="/announcements" backLabel="Back to announcements" /> : <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

/** What stands in the form. Times are as in the fields: UTC, to the minute. */
interface Fields {
  title: string;
  message: string;
  priority: AnnouncementDetail["priority"];
  audience: AnnouncementDetail["audience"];
  businesses: readonly Target[];
  plans: readonly Target[];
  later: boolean;
  startsAt: string;
  endsAt: string;
}
type Problems = Readonly<Record<string, string>>;

const minute = (time: string | null | undefined) => time?.slice(0, 16) ?? "";
const instant = (typed: string) => (typed ? `${typed}:00Z` : null);
const fieldsOf = (announcement: AnnouncementDetail | undefined): Fields => ({
  title: announcement?.title ?? "",
  message: announcement?.message ?? "",
  priority: announcement?.priority ?? "INFO",
  audience: announcement?.audience ?? "ALL",
  businesses: announcement?.audience === "BUSINESSES" ? announcement.targets : [],
  plans: announcement?.audience === "PLANS" ? announcement.targets : [],
  later: Boolean(announcement?.startsAt),
  startsAt: minute(announcement?.startsAt),
  endsAt: minute(announcement?.endsAt),
});
const idsOf = ({ audience, businesses, plans }: Fields) => (audience === "ALL" ? [] : audience === "PLANS" ? plans : businesses).map(({ id }) => id);
const isPast = (typed: string) => typed !== "" && Date.parse(`${typed}:00Z`) <= Date.now();

type Values = Omit<OperatorAnnouncementFields, "startsAt" | "endsAt"> & { startsAt: string | null; endsAt: string | null };
function read(fields: Fields): { values?: Values; problems: Problems } {
  const { title, message, priority, audience, later, startsAt, endsAt } = fields;
  const values = { title, message, priority, audience, audienceIds: idsOf(fields), startsAt: later ? instant(startsAt) : null, endsAt: priority === "CRITICAL" ? null : instant(endsAt) };
  const problems: Record<string, string> = {};
  if (later && !startsAt) problems.startsAt = "Choose when it appears.";
  else if (later && isPast(startsAt)) problems.startsAt = "Choose a time in the future.";
  if (values.endsAt && isPast(endsAt)) problems.endsAt = "Choose a time in the future.";
  const checked = operatorAnnouncementCreate.safeParse(values);
  if (!checked.success) for (const { path, message: said } of checked.error.issues) problems[String(path[0])] ??= said;
  return { ...(Object.keys(problems).length === 0 && { values }), problems };
}

const audiences = [
  { value: "ALL", label: "All businesses", text: "Every business, new ones too" },
  { value: "BUSINESSES", label: "Chosen businesses", text: "Up to 200" },
  { value: "PLANS", label: "By plan", text: "Whoever has the plan at the time" },
] as const;
const priorityChoices = (["INFO", "IMPORTANT", "CRITICAL"] as const).map((value) => ({ value, ...priorities[value] }));

function Choice<T extends string>({ legend, name, value, options, onChange }: { legend: string; name: string; value: T; options: ReadonlyArray<{ value: T; label: string; text: string }>; onChange: (value: T) => void }) {
  return (
    <fieldset>
      <legend>
        {legend}
        <span className="req" aria-hidden="true">
          *
        </span>
      </legend>
      <div className="module-grid">
        {options.map((option) => (
          <label key={option.value} className="module-pick check">
            <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} />
            <span className="grow">
              {option.label}
              <span className="sub">{option.text}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Starts from the announcement as first read, so that a later change by someone else is a conflict and not overwritten. */
function Editor({ announcement, onSaved, onReload }: { announcement?: AnnouncementDetail; onSaved?: () => void; onReload?: () => Promise<void> }) {
  const router = useRouter();
  const toast = useToast();
  const client = useQueryClient();
  const refresh = useRefresh();
  const form = useRef<HTMLFormElement>(null);
  const [first] = useState(announcement);
  const [saved, setSaved] = useState(() => fieldsOf(first));
  const [fields, setFields] = useState(saved);
  const [errors, setErrors] = useState<Problems>({});
  const [failed, setFailed] = useState<unknown>();
  const [pending, setPending] = useState<"save" | "publish" | "reload">();
  const [publishing, setPublishing] = useState<AnnouncementDetail>();
  const audienceIds = useMemo(() => idsOf(fields), [fields]);
  const reach = useReach({ audience: fields.audience, audienceIds });
  const guard = useLeaveGuard(JSON.stringify(fields) !== JSON.stringify(saved));
  const back = first ? `/announcements/${first.id}` : "/announcements";

  function set(change: Partial<Fields>, ...solved: string[]) {
    setFields((before) => ({ ...before, ...change }));
    if (solved.some((field) => errors[field])) setErrors((before) => Object.fromEntries(Object.entries(before).filter(([field]) => !solved.includes(field))));
  }
  /** Shows what is wrong and goes to the first of it. */
  function point(wrong: Problems) {
    flushSync(() => setErrors(wrong));
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]:enabled')?.focus();
  }
  async function save(step: "save" | "publish") {
    if (pending) return;
    setFailed(undefined);
    const { values, problems } = read(fields);
    if (!values) return point(problems);
    setPending(step);
    try {
      const { data } = first
        ? await api<Schema["OperatorAnnouncementResponse"]>("PUT", pathOf(first.id), { body: { ...values, version: first.version } })
        : await api<Schema["OperatorAnnouncementResponse"]>("POST", "announcements", { body: values });
      onSaved?.();
      client.setQueryData(["announcement", data.id], { data });
      void refresh();
      setSaved(fields);
      if (step === "publish") return setPublishing(data);
      toast("Draft saved", { detail: "Nobody sees it until it is published." });
      router.push(`/announcements/${data.id}`);
    } catch (error) {
      setFailed(error);
      if (error instanceof ApiFailure && Object.keys(error.details).length > 0) point(error.details);
      setPending(undefined);
    }
  }
  const conflict = failed instanceof ApiFailure && failed.code === "VERSION_CONFLICT";
  const count = reach.isError ? undefined : reach.data;
  const reaches: ReactNode = fields.audience !== "ALL" && audienceIds.length === 0 ? "Nobody is chosen yet." : count === undefined ? (reach.isError ? "The number of businesses is not available." : "Counting businesses…") : `Reaches ${businessesText(count)} now.`;

  return (
    <>
      <PageHeader title={first ? "Edit announcement" : "New announcement"} description="Keep it short. Members see the title and the message above every page of the CRM." />
      {first?.status === "SCHEDULED" && (
        <Callout icon={CalendarClock}>
          <strong>This announcement is scheduled.</strong> Saving makes it a draft again, and it won’t appear until you schedule it anew.
        </Callout>
      )}
      {conflict ? (
        <Callout
          tone="danger"
          action={
            <Button
              small
              pending={pending === "reload"}
              onClick={async () => {
                setPending("reload");
                await onReload?.();
                setPending(undefined);
              }}
            >
              Load the latest
            </Button>
          }
        >
          <strong>Someone else changed this announcement meanwhile.</strong> Nothing was saved. Loading the latest replaces what you typed here.
        </Callout>
      ) : (
        failed !== undefined && <FailureCallout error={failed} />
      )}
      <form
        method="post"
        noValidate
        ref={form}
        className="announcement-editor"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          void save("save");
        }}
      >
        <div className="stack">
          <Panel title="Message">
            <div className="stack">
              <TextField label="Title" name="title" required autoComplete="off" maxLength={limits.title} value={fields.title} error={errors.title} onChange={({ target }) => set({ title: target.value }, "title")} />
              <TextArea label="Message" name="message" required rows={3} maxLength={limits.message} hint={`${number(fields.message.length)} of ${limits.message} characters. Plain text.`} value={fields.message} error={errors.message} onChange={({ target }) => set({ message: target.value }, "message")} />
              <Choice legend="Priority" name="priority" value={fields.priority} options={priorityChoices} onChange={(priority) => set({ priority }, "priority", "endsAt")} />
            </div>
          </Panel>
          <Panel title="Audience">
            <div className="stack">
              <Choice legend="Who sees it" name="audience" value={fields.audience} options={audiences} onChange={(audience) => set({ audience }, "audienceIds")} />
              {fields.audience === "BUSINESSES" && <BusinessesChoice chosen={fields.businesses} invalid={Boolean(errors.audienceIds)} onChange={(businesses) => set({ businesses }, "audienceIds")} />}
              {fields.audience === "PLANS" && <PlansChoice chosen={fields.plans} invalid={Boolean(errors.audienceIds)} onChange={(plans) => set({ plans }, "audienceIds")} />}
              {errors.audienceIds && (
                <span className="error-text" role="alert">
                  <Icon of={CircleAlert} />
                  {errors.audienceIds}
                </span>
              )}
            </div>
          </Panel>
          <Panel title="Time" description="In UTC">
            <div className="stack">
              <Choice
                legend="When it appears"
                name="timing"
                value={fields.later ? "LATER" : "NOW"}
                options={[
                  { value: "NOW", label: "When published", text: "At once" },
                  { value: "LATER", label: "At a set time", text: "By itself, once scheduled" },
                ]}
                onChange={(timing) => set({ later: timing === "LATER" }, "startsAt", "endsAt")}
              />
              <div className="form-grid">
                {fields.later && <TextField label="From" name="startsAt" type="datetime-local" required value={fields.startsAt} error={errors.startsAt} onChange={({ target }) => set({ startsAt: target.value }, "startsAt", "endsAt")} />}
                {fields.priority === "CRITICAL" ? (
                  <p className="small muted">A critical message has no end. It stays until you archive it.</p>
                ) : (
                  <TextField label="Until" name="endsAt" type="datetime-local" hint="Empty: until you archive it." value={fields.endsAt} error={errors.endsAt} onChange={({ target }) => set({ endsAt: target.value }, "endsAt")} />
                )}
              </div>
            </div>
          </Panel>
        </div>
        <Panel
          title="Preview"
          footer={
            <>
              <LinkButton href={back}>Cancel</LinkButton>
              <Button type="submit" pending={pending === "save"} pendingLabel="Saving…">
                Save draft
              </Button>
              <Button variant="primary" pending={pending === "publish"} pendingLabel="Saving…" onClick={() => save("publish")}>
                Review and publish
              </Button>
            </>
          }
        >
          <div className="stack-sm">
            <Banner {...fields} />
            <p className="small muted" role="status">
              {reaches}
            </p>
          </div>
        </Panel>
      </form>
      {publishing && <PublishDialog announcement={publishing} close={() => router.push(`/announcements/${publishing.id}`)} />}
      {guard}
    </>
  );
}
