import type { OperatorEmailDraft, OperatorEmailPublish, OperatorEmailRestore, OperatorEmailText } from "@folio/contracts/operator-console";
import { operators } from "@folio/database/schema/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { inArray } from "drizzle-orm";
import { webOrigin } from "../auth/public.js";
import {
  OperatorDatabase, SystemEmails, apiError, lockSystemEmail, notFound, outbox, publishSystemEmailText, showSystemEmail, storeSystemEmailDraft, systemEmailDraft, systemEmailIssues, systemEmailRows, systemEmailSamples, systemEmailVersion, systemEmailVersions, type SystemEmail, type SystemEmailText, type Transaction,
} from "../platform/public.js";
import type { OperatorEmail, OperatorEmailDetail, OperatorEmailPreviewResult } from "./email-templates-types.js";
import type { Source } from "./http.js";
import { OperatorLog, writeLog, type LogEntry } from "./log.js";
import type { OperatorContext } from "./sign-in.js";

export const systemEmailTestDue = { type: "operator-console.system-email-test-requested", version: 1 } as const;
/** How many versions the page lists. */
const HISTORY = 50;

export const samplesOf = (email: SystemEmail) => systemEmailSamples(email, webOrigin());

const draftOf = (row: { draftSubject: string | null; draftBody: string | null } | undefined): SystemEmailText | null =>
  row?.draftSubject && row.draftBody ? { subject: row.draftSubject, body: row.draftBody } : null;
const usable = (email: SystemEmail, text: SystemEmailText | undefined) => text !== undefined && systemEmailIssues(email, text).length === 0;

/** What a test shows: the draft, else what is sent now. */
export async function latestText(tx: Transaction, email: SystemEmail): Promise<SystemEmailText> {
  const draft = draftOf(await systemEmailDraft(tx, email.key));
  if (draft && usable(email, draft)) return draft;
  const [published] = await systemEmailVersions(tx, email.key, 1);
  return published && usable(email, published) ? published : email;
}

/** 409 with what is wrong with each field. */
function refuseIssues(email: SystemEmail, text: SystemEmailText) {
  const issues = systemEmailIssues(email, text);
  if (issues.length > 0) throw apiError(409, "EMAIL_NOT_READY", "This text cannot be sent yet.", Object.fromEntries(issues.map(({ field, message }) => [field, message])));
}

async function namesOf(tx: Transaction, ids: ReadonlyArray<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.flatMap((id) => id ?? []))];
  const rows = wanted.length === 0 ? [] : await tx.select({ id: operators.id, name: operators.name }).from(operators).where(inArray(operators.id, wanted));
  return new Map(rows.map(({ id, name }) => [id, name]));
}

/** The emails Folio sends to customers on its own behalf (BR-OPS-033): drafts, versions, preview and tests. */
@Injectable()
export class EmailTemplates {
  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(OperatorLog) private readonly log: OperatorLog,
    @Inject(SystemEmails) private readonly emails: SystemEmails,
  ) {}

  list(): Promise<{ data: OperatorEmail[] }> {
    return this.console.run(async (tx) => {
      const { published, drafts } = await systemEmailRows(tx);
      const names = await namesOf(tx, [...published.values()].map(({ publishedBy }) => publishedBy));
      const data = this.emails.list().map((email): OperatorEmail => {
        const live = published.get(email.key);
        const { key, name, category, description } = email;
        return {
          key, name, category, description,
          subject: (live && usable(email, live) ? live : email).subject,
          publishedNumber: live?.number ?? 0,
          publishedAt: live?.publishedAt.toISOString() ?? null,
          publishedBy: (live && names.get(live.publishedBy)) ?? null,
          hasDraft: draftOf(drafts.get(key)) !== null,
          usable: !live || usable(email, live),
        };
      });
      return { data };
    });
  }

  get(key: string): Promise<{ data: OperatorEmailDetail }> {
    const email = this.find(key);
    return this.console.run(async (tx) => {
      const row = await systemEmailDraft(tx, key);
      const versions = await systemEmailVersions(tx, key, HISTORY);
      const live = versions[0];
      const names = await namesOf(tx, [row?.draftBy, ...versions.map(({ publishedBy }) => publishedBy)]);
      const draft = draftOf(row);
      const issues = live ? systemEmailIssues(email, live) : [];
      const sent = live && issues.length === 0 ? live : email;
      const { name, category, description, subject, body } = email;
      return {
        data: {
          key, name, category, description,
          version: row?.version ?? 0,
          variables: Object.entries(email.variables).map(([variable, { about, required }]) => ({ name: variable, about, sample: samplesOf(email)[variable] ?? "", required: required ?? false })),
          sent: { number: sent === live ? live.number : 0, subject: sent.subject, body: sent.body },
          issues,
          draft: draft && row?.draftAt ? { ...draft, savedAt: row.draftAt.toISOString(), savedBy: (row.draftBy && names.get(row.draftBy)) ?? null, issues: systemEmailIssues(email, draft) } : null,
          standard: { subject, body },
          versions: versions.map((version) => ({ number: version.number, subject: version.subject, body: version.body, note: version.note, publishedAt: version.publishedAt.toISOString(), publishedBy: names.get(version.publishedBy) ?? null })),
        },
      };
    });
  }

  /** What a text would look like with sample values, and what stops it from being published. */
  preview(key: string, text: OperatorEmailText): { data: OperatorEmailPreviewResult } {
    const email = this.find(key);
    return { data: { ...showSystemEmail(text, samplesOf(email), email), issues: systemEmailIssues(email, text) } };
  }

  /** A draft may still have issues: they stop publishing, not writing. */
  async saveDraft(key: string, { version, subject, body }: OperatorEmailDraft, actor: OperatorContext, source: Source) {
    await this.change(key, { actor, source, action: "email.save-draft" }, async (tx) => {
      await lockSystemEmail(tx, key, version);
      await storeSystemEmailDraft(tx, key, { subject, body }, actor.id);
      return {};
    });
    return this.get(key);
  }

  async discardDraft(key: string, version: number, actor: OperatorContext, source: Source) {
    await this.change(key, { actor, source, action: "email.discard-draft" }, async (tx) => {
      if (!draftOf(await lockSystemEmail(tx, key, version))) throw apiError(409, "NO_DRAFT", "There is no draft to discard.");
      await storeSystemEmailDraft(tx, key, null, actor.id);
      return {};
    });
    return this.get(key);
  }

  async publish(key: string, { version, note }: OperatorEmailPublish, actor: OperatorContext, source: Source) {
    await this.change(key, { actor, source, action: "email.publish" }, async (tx, email) => {
      const draft = draftOf(await lockSystemEmail(tx, key, version));
      if (!draft) throw apiError(409, "NO_DRAFT", "There is no draft to publish.");
      refuseIssues(email, draft);
      const [live] = await systemEmailVersions(tx, key, 1);
      const current = live ?? email;
      if (current.subject === draft.subject && current.body === draft.body) throw apiError(409, "NOTHING_CHANGED", "The draft says the same as the published text.");
      const number = await publishSystemEmailText(tx, key, draft, note, actor.id);
      return { before: { version: number - 1, subject: current.subject }, after: { version: number, subject: draft.subject }, details: { note } };
    });
    return this.get(key);
  }

  /** Puts an earlier text into the draft, over what was there. Nothing is sent or published by it. */
  async restore(key: string, { version, number }: OperatorEmailRestore, actor: OperatorContext, source: Source) {
    await this.change(key, { actor, source, action: "email.restore-version" }, async (tx, email) => {
      await lockSystemEmail(tx, key, version);
      const text = number === 0 ? email : await systemEmailVersion(tx, key, number);
      if (!text) throw apiError(409, "VERSION_NOT_FOUND", "This version does not exist.");
      await storeSystemEmailDraft(tx, key, { subject: text.subject, body: text.body }, actor.id);
      return { details: { restored: number } };
    });
    return this.get(key);
  }

  /** Asks the worker to send it: this process has no mail login. The address is the operator's own and cannot be chosen. */
  async sendTest(key: string, version: number, actor: OperatorContext, source: Source): Promise<{ data: { to: string } }> {
    const { to } = await this.change(key, { actor, source, action: "email.send-test" }, async (tx, email) => {
      const row = await systemEmailDraft(tx, key);
      if ((row?.version ?? 0) !== version) throw apiError(409, "VERSION_CONFLICT", "This email was changed meanwhile. Reload the page and try again.");
      const draft = draftOf(row);
      if (draft) refuseIssues(email, draft);
      const [operator] = await tx.select({ email: operators.email }).from(operators).where(inArray(operators.id, [actor.id]));
      if (!operator) throw notFound();
      await outbox.add(tx, { ...systemEmailTestDue, payload: { operatorId: actor.id, key }, actorMembershipId: null });
      return { details: { text: draft ? "DRAFT" : "PUBLISHED" }, to: operator.email };
    });
    return { data: { to } };
  }

  private find(key: string): SystemEmail {
    const email = this.emails.find(key);
    if (!email) throw notFound();
    return email;
  }

  /** Makes a change and its log entry together; what was refused or broke is logged as such. */
  private async change<T extends Pick<LogEntry, "before" | "after" | "details">>(key: string, facts: Pick<LogEntry, "actor" | "source" | "action">, work: (tx: Transaction, email: SystemEmail) => Promise<T>): Promise<T> {
    const email = this.find(key);
    const entry: LogEntry = { ...facts, resource: { type: "email", id: key, label: email.name } };
    return this.log.attempt(entry, () =>
      this.console.run(async (tx) => {
        const done = await work(tx, email);
        const { before, after, details } = done;
        await writeLog(tx, "SUCCESS", { ...entry, ...(before && { before }), ...(after && { after }), ...(details && { details }) });
        return done;
      }),
    );
  }
}
