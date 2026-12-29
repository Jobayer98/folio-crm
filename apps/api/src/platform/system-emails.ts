import { systemEmailTemplates as templates, systemEmailVersions as versions } from "@folio/database/schema/platform";
import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Transaction } from "./database.js";
import { apiError } from "./errors.js";
import { log } from "./log.js";
import { mailBody, type MailBlock } from "./mail-content.js";
import { Participants, defineKind } from "./participants.js";

/** The one address an email can lead to. The server makes it, so nobody can write a link to somewhere else. */
const LINK = "action.url";
const variable = /\{\{([^{}]*)\}\}/g;
const ownLink = /^\[([^[\]]+)\]\(\{\{\s*action\.url\s*\}\}\)$/;

export type SystemEmailCategory = "ACCOUNT" | "SECURITY" | "INVITATIONS" | "SUBSCRIPTIONS" | "TASKS" | "SUPPORT";
export interface SystemEmailText {
  subject: string;
  /** Paragraphs apart by an empty line; `[text]({{action.url}})` in a paragraph of its own is the link. */
  body: string;
}
export interface SystemEmailVariable {
  about: string;
  /** Shown in the preview and sent in a test. */
  sample: string;
  /** The email does not do its job without it, so the text must have it. */
  required?: true;
  /** Text that somebody wrote over several lines. It keeps them in the body; any other value is one line. */
  lines?: true;
}
/** An email Folio sends on its own behalf (BR-OPS-033), with the text that counts until staff publish another. */
export interface SystemEmail<Name extends string = string> extends SystemEmailText {
  key: string;
  name: string;
  category: SystemEmailCategory;
  description: string;
  variables: Readonly<Record<Name, SystemEmailVariable>>;
}
export interface SystemEmailIssue {
  field: "subject" | "body";
  message: string;
}
export interface SystemEmailBlock {
  text: string;
  link: boolean;
}

const SystemEmailKind = defineKind<SystemEmail>("system-email", { owner: "platform" });

/** Throws for a text of its own that could not be published: the code's version is what everything falls back to. */
export function defineSystemEmail<Name extends string>(email: SystemEmail<Name>): SystemEmail<Name> {
  const [issue] = systemEmailIssues(email, email);
  if (issue) throw new Error(`System email ${email.key}: ${issue.message}`);
  return Object.freeze(email);
}

const namesIn = (text: string) => [...text.matchAll(variable)].map(([, name = ""]) => name.trim());
const paragraphs = (body: string) => body.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/).map((part) => part.trim()).filter(Boolean);

/** What stops a text from being sent as this email, at most one message per field. */
export function systemEmailIssues(email: SystemEmail, { subject, body }: SystemEmailText): SystemEmailIssue[] {
  const problem = (text: string): string | undefined => {
    const unknown = namesIn(text).find((name) => !Object.hasOwn(email.variables, name));
    if (unknown !== undefined) return `{{${unknown}}} is not available in this email.`;
    if (/\{\{|\}\}/.test(text.replace(variable, ""))) return "Write a variable as {{name}}, with two braces on each side.";
    return undefined;
  };
  const inSubject = !subject.trim() ? "Enter a subject." : namesIn(subject).includes(LINK) ? "The link cannot be in the subject." : problem(subject);
  const inBody = () => {
    const found = paragraphs(body);
    if (found.length === 0) return "Enter the text.";
    const wrong = problem(body);
    if (wrong) return wrong;
    if (found.some((part) => !ownLink.test(part) && (namesIn(part).includes(LINK) || /\[[^[\]]+\]\([^()]*\)/.test(part)))) {
      return Object.hasOwn(email.variables, LINK) ? `Write a link as [text]({{${LINK}}}), in a paragraph of its own. It cannot lead anywhere else.` : "This email has no link.";
    }
    const missing = Object.entries(email.variables).find(([name, { required }]) => required && !namesIn(body).includes(name))?.[0];
    if (missing === LINK) return `This email needs its link: [text]({{${LINK}}}).`;
    return missing && `This email needs {{${missing}}}.`;
  };
  const wrongBody = inBody();
  return [...(inSubject ? [{ field: "subject" as const, message: inSubject }] : []), ...(wrongBody ? [{ field: "body" as const, message: wrongBody }] : [])];
}

/** One line of text whatever the value holds, so that a name cannot start a paragraph or a header. */
const plain = (value: string) => value.replace(/[\s\p{Cc}]+/gu, " ").trim();
/** Puts values in once: braces inside a value stay what they are. An unknown variable stays as written. */
const fill = (text: string, values: Readonly<Record<string, string>>, variables?: SystemEmail["variables"]) =>
  text.replace(variable, (written: string, name: string) => {
    const key = name.trim();
    if (!Object.hasOwn(values, key)) return written;
    const value = values[key] ?? "";
    return variables?.[key]?.lines ? value.split(/\r\n?|\n/).map(plain).join("\n").trim() : plain(value);
  });

/** The email as its reader sees it. For a text with issues it is only an impression. */
export function showSystemEmail({ subject, body }: SystemEmailText, values: Readonly<Record<string, string>>, email?: Pick<SystemEmail, "variables">): { subject: string; blocks: SystemEmailBlock[] } {
  const blocks = paragraphs(body).map((part) => {
    const label = ownLink.exec(part)?.[1];
    return { text: fill(label ?? part, values, email?.variables), link: label !== undefined };
  });
  return { subject: fill(subject, values), blocks };
}

/** Subject, plain text and HTML. Everything is escaped, so markup in the text or in a value is only text. */
export function renderSystemEmail(content: SystemEmailText, values: Readonly<Record<string, string>>, email?: Pick<SystemEmail, "variables">): { subject: string; text: string; html: string } {
  const { subject, blocks } = showSystemEmail(content, values, email);
  return { subject, ...mailBody(blocks.map(({ text, link }): MailBlock => (link ? { label: text, url: values[LINK] ?? "" } : text))) };
}

export const systemEmailSamples = (email: SystemEmail, link: string): Record<string, string> =>
  Object.fromEntries(Object.entries(email.variables).map(([name, { sample }]) => [name, name === LINK ? link : sample]));

/** The emails Folio sends, and what each says now. The module that sends one registers it. */
@Injectable()
export class SystemEmails {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  register(...emails: SystemEmail[]) {
    for (const email of emails) this.participants.register(SystemEmailKind, { name: email.key, impl: email });
  }

  list(): SystemEmail[] {
    return this.participants.list(SystemEmailKind).map(({ impl }) => impl);
  }

  find(key: string): SystemEmail | undefined {
    return this.participants.find(SystemEmailKind, key);
  }

  /** The email with these values: the published text, or the code's when there is none or it cannot be used any more. */
  async compose<Name extends string>(tx: Transaction, email: SystemEmail<Name>, values: Readonly<Record<NoInfer<Name>, string>>) {
    const [published] = await tx
      .select({ number: versions.number, subject: versions.subject, body: versions.body })
      .from(versions)
      .where(eq(versions.key, email.key))
      .orderBy(desc(versions.number))
      .limit(1);
    const usable = published && systemEmailIssues(email, published).length === 0;
    if (published && !usable) log.error("A published system email cannot be used; the text in the code is sent.", { errorCode: "SYSTEM_EMAIL_UNUSABLE", handler: email.key });
    return renderSystemEmail(usable ? published : email, values, email);
  }
}

export type SystemEmailDraftRow = typeof templates.$inferSelect;
export type SystemEmailVersionRow = typeof versions.$inferSelect;

/** The latest version of every email that has one, and every draft. For the console's role. */
export async function systemEmailRows(tx: Transaction) {
  const latest = await tx.selectDistinctOn([versions.key]).from(versions).orderBy(versions.key, desc(versions.number));
  const drafts = await tx.select().from(templates);
  return { published: new Map(latest.map((row) => [row.key, row])), drafts: new Map(drafts.map((row) => [row.key, row])) };
}

export async function systemEmailVersions(tx: Transaction, key: string, limit: number): Promise<SystemEmailVersionRow[]> {
  return tx.select().from(versions).where(eq(versions.key, key)).orderBy(desc(versions.number)).limit(limit);
}
export async function systemEmailVersion(tx: Transaction, key: string, number: number): Promise<SystemEmailVersionRow | undefined> {
  const [row] = await tx.select().from(versions).where(and(eq(versions.key, key), eq(versions.number, number)));
  return row;
}
export async function systemEmailDraft(tx: Transaction, key: string): Promise<SystemEmailDraftRow | undefined> {
  const [row] = await tx.select().from(templates).where(eq(templates.key, key));
  return row;
}

/** The email's row, locked until the unit of work ends, as the caller last saw it. Version 0 is one nobody changed. */
export async function lockSystemEmail(tx: Transaction, key: string, version: number): Promise<SystemEmailDraftRow> {
  await tx.insert(templates).values({ key }).onConflictDoNothing({ target: templates.key });
  const [row] = await tx.select().from(templates).where(eq(templates.key, key)).for("no key update");
  if (row?.version !== version) throw apiError(409, "VERSION_CONFLICT", "This email was changed meanwhile. Reload the page and try again.");
  return row;
}

const changed = { version: sql`${templates.version} + 1`, updatedAt: sql`statement_timestamp()` };

export async function storeSystemEmailDraft(tx: Transaction, key: string, draft: SystemEmailText | null, by: string): Promise<void> {
  await tx
    .update(templates)
    .set({ draftSubject: draft?.subject ?? null, draftBody: draft?.body ?? null, draftBy: draft && by, draftAt: draft && sql`statement_timestamp()`, ...changed })
    .where(eq(templates.key, key));
}

/** Adds the next version, which counts from the next email on, and ends the draft. The caller holds the email's lock. */
export async function publishSystemEmailText(tx: Transaction, key: string, content: SystemEmailText, note: string, by: string): Promise<number> {
  const [latest] = await systemEmailVersions(tx, key, 1);
  const number = (latest?.number ?? 0) + 1;
  await tx.insert(versions).values({ key, number, subject: content.subject, body: content.body, note, publishedBy: by });
  await storeSystemEmailDraft(tx, key, null, by);
  return number;
}
