import { randomUUID } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { readInboundPayloadDays } from "@folio/config/env";
import {
  beyondInput,
  builtInQuestionType,
  checkAnswers,
  isFormBuiltIn,
  submitFormInput,
  type FormField,
  type FormQuestion,
} from "@folio/contracts/capture-forms";
import type { CustomValue } from "@folio/contracts/custom-values";
import { captureFormVersions as versions, captureForms as forms, captureSources as sources } from "@folio/database/schema/acquisition";
import { and, eq, sql } from "drizzle-orm";
import type { Request } from "express";
import { webOrigin } from "../auth/public.js";
import { formCustomFields } from "../customization/public.js";
import {
  Database,
  InboundLedger,
  InboundSources,
  Participants,
  PublicTargets,
  apiError,
  invalid,
  notFound,
  type InboundDelivery,
  type InboundOutcome,
  type PublicTarget,
  type Transaction,
} from "../platform/public.js";
import { workspaceSettings, type DelegatedPrincipal } from "../tenancy/public.js";
import { ChallengeVerifiers } from "./challenge.js";
import { FormTokens, TOKEN_MAX_AGE_MS, TOKEN_MIN_AGE_MS } from "./form-tokens.js";
import { LeadCapture } from "./processing.js";
import type { PublicFormResponse, SubmittedFormResponse } from "./types.js";

export const FORM_READ_ENDPOINT = "acquisition.form-read";
export const FORM_SUBMIT_ENDPOINT = "acquisition.form-submit";
export const FORM_SOURCE = "form.submission";

/** What the ledger keeps of a submission until it is processed; nothing a visitor typed when it is refused. */
type Stored =
  | { version: number; refused: "SPAM_SUSPECTED" | "CONSENT_MISSING"; consentGiven: boolean | null }
  | { version: number; refused?: undefined; consentGiven: boolean | null; values: Record<string, CustomValue>; utm: Record<string, string> };

interface Shown {
  workspaceName: string;
  region: string | null;
  allowedOrigins: string[];
  version: number;
  title: string;
  questions: FormQuestion[];
  /** Every field of the version, hidden and since-archived ones too. */
  keys: Set<string>;
  consent: { text: string; required: boolean } | null;
  successMessage: string;
  redirectUrl: string | null;
}

/**
 * The visitor's side of a form (BR-ACQ-016 to 018): what the hosted page shows, and submissions into the inbound
 * ledger, which become leads through the capture every source shares. The guard has found the form by its address;
 * anything it cannot find is one uniform 404.
 */
@Injectable()
export class FormIntake implements OnModuleInit {
  private readonly payloadDays = readInboundPayloadDays(process.env);

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(InboundLedger) private readonly ledger: InboundLedger,
    @Inject(LeadCapture) private readonly capture: LeadCapture,
    @Inject(FormTokens) private readonly tokens: FormTokens,
  ) {}

  onModuleInit() {
    const lookup = async (tx: Transaction): Promise<PublicTarget | null> => {
      const { rows } = await tx.execute<{ source_id: string; workspace_id: string; active: boolean }>(
        sql`select source_id, workspace_id, active from capture_form_targets`,
      );
      const row = rows[0];
      return row ? { id: row.source_id, workspaceId: row.workspace_id, active: row.active } : null;
    };
    this.participants.register(PublicTargets, { name: FORM_READ_ENDPOINT, impl: { name: FORM_READ_ENDPOINT, lookup, verify: () => true } });
    this.participants.register(PublicTargets, {
      name: FORM_SUBMIT_ENDPOINT,
      // Only the hosted page submits, wherever it is framed; a script on another site is not told the form exists.
      impl: { name: FORM_SUBMIT_ENDPOINT, lookup, verify: (_target, req) => [undefined, webOrigin()].includes(req.get("origin")) },
    });
    this.participants.register(InboundSources, {
      name: FORM_SOURCE,
      impl: { source: FORM_SOURCE, retentionDays: this.payloadDays, process: (tx, delivery) => this.process(tx, delivery) },
    });
  }

  async show(target: PublicTarget): Promise<PublicFormResponse> {
    const form = await this.read(target);
    return {
      data: {
        workspaceName: form.workspaceName,
        title: form.title,
        questions: form.questions,
        consent: form.consent,
        phoneRegion: form.region,
        allowedOrigins: form.allowedOrigins,
        formVersion: form.version,
        token: this.tokens.issue(target.id, form.version),
      },
    };
  }

  /**
   * Accepts a submission. Suspected spam gets the very answer a visitor gets, and only its refusal is stored. Answers a
   * visitor can correct are 400 with a message per question, and leave the token good for the next try.
   */
  async submit(target: PublicTarget, req: Request, raw: Buffer): Promise<SubmittedFormResponse> {
    let body: unknown;
    try {
      body = JSON.parse(raw.toString("utf8"));
    } catch {
      throw apiError(400, "INVALID_INPUT", "Invalid request body.");
    }
    const parsed = submitFormInput.safeParse(body);
    if (!parsed.success) throw invalid(parsed.error);
    const input = parsed.data;
    const current = await this.read(target);
    const answer: SubmittedFormResponse = { data: { message: current.successMessage, redirectUrl: current.redirectUrl } };

    const token = this.tokens.read(target.id, input.token);
    const form = token && token.version !== current.version ? await this.read(target, token.version) : current;
    const questions = new Map(form.questions.map((question) => [question.key, question]));
    if (
      input.website !== "" ||
      !token ||
      token.age < TOKEN_MIN_AGE_MS ||
      token.age > TOKEN_MAX_AGE_MS ||
      // The page sends only its own questions, and its inputs stop at each field's length.
      Object.entries(input.answers).some(([key, value]) => {
        const question = questions.get(key);
        return question ? beyondInput(question, value) : !form.keys.has(key);
      }) ||
      !(await this.challenged(req, target.id))
    ) {
      // Its own ID each time: a forged or used token says nothing about which submission this is.
      await this.store(target, randomUUID(), { version: form.version, refused: "SPAM_SUSPECTED", consentGiven: null });
      return answer;
    }

    const { errors, values } = checkAnswers(form.questions, input.answers, form.region);
    if (Object.keys(errors).length > 0) {
      const details = Object.fromEntries(Object.entries(errors).map(([key, message]) => [`answers.${key}`, message]));
      throw apiError(400, "INVALID_INPUT", "Check the form and try again.", details);
    }
    if (form.consent?.required && !input.consent) {
      await this.store(target, `${token.id}.no-consent`, { version: form.version, refused: "CONSENT_MISSING", consentGiven: false });
      throw apiError(400, "CONSENT_MISSING", "Tick the box to agree before sending.", { consent: "Tick the box to agree." });
    }
    // One submission per rendered page: a double click, or a retry after a lost answer, repeats the token's ID.
    await this.store(target, token.id, {
      version: form.version,
      consentGiven: form.consent ? input.consent : null,
      values,
      utm: Object.fromEntries(Object.entries(input.utm).filter(([, value]) => value.trim() !== "")),
    });
    return answer;
  }

  private store(target: PublicTarget, externalId: string, stored: Stored) {
    return this.ledger.receive({
      workspaceId: target.workspaceId,
      source: FORM_SOURCE,
      targetId: target.id,
      externalId,
      body: Buffer.from(JSON.stringify(stored)),
    });
  }

  private async challenged(req: Request, sourceId: string) {
    for (const { impl } of this.participants.list(ChallengeVerifiers)) if (!(await impl.verify(req, sourceId))) return false;
    return true;
  }

  /** The form as shown at a version, by default the current one. Fields archived since are no longer asked. */
  private read(target: PublicTarget, version?: number): Promise<Shown> {
    const workspaceId = target.workspaceId as string;
    return this.database.run({ workspaceId }, async (tx) => {
      const [row] = await tx
        .select({ form: forms, version: versions })
        .from(forms)
        .innerJoin(versions, and(eq(versions.workspaceId, forms.workspaceId), eq(versions.sourceId, forms.sourceId), eq(versions.version, version ?? forms.currentVersion)))
        .where(and(eq(forms.workspaceId, workspaceId), eq(forms.sourceId, target.id)));
      if (!row) throw notFound();
      const fields = row.version.fields as FormField[];
      const settings = await workspaceSettings(tx, workspaceId);
      return {
        workspaceName: settings.name,
        region: settings.defaultPhoneRegion,
        allowedOrigins: row.form.allowedOrigins,
        version: row.version.version,
        title: row.version.title,
        questions: await questionsOf(tx, workspaceId, fields),
        keys: new Set(fields.map((field) => field.key)),
        consent: row.version.consentText === null ? null : { text: row.version.consentText, required: row.version.consentRequired },
        successMessage: row.version.successMessage,
        redirectUrl: row.version.redirectUrl,
      };
    });
  }

  /** The ledger's processor: the stored answers of the version shown, through the capture every source shares. */
  private async process(tx: Transaction, delivery: InboundDelivery): Promise<InboundOutcome> {
    if (!delivery.payload || !delivery.targetId) return { status: "REJECTED", errorCode: "PAYLOAD_MISSING" };
    const stored = JSON.parse(delivery.payload.toString("utf8")) as Stored;
    const [source] = await tx
      .select()
      .from(sources)
      .where(and(eq(sources.workspaceId, delivery.workspaceId), eq(sources.id, delivery.targetId)));
    if (!source) return { status: "REJECTED", errorCode: "SOURCE_NOT_CONFIGURED" };
    // The form answered while it was active, so what it accepted counts even if it was paused a moment later.
    const principal: DelegatedPrincipal = {
      kind: "INTEGRATION",
      workspaceId: delivery.workspaceId,
      id: source.id,
      source: "FORM",
      ceiling: new Set(["leads.create", "leads.assign"] as const),
      visibility: "NONE",
      label: source.displayName,
    };
    const outcome = await this.capture.record(tx, principal, source, {
      deliveryId: delivery.id,
      externalId: delivery.externalId,
      receivedAt: delivery.receivedAt,
      mappingVersion: stored.version,
      recorded: { formVersion: stored.version, consentGiven: stored.consentGiven },
      ...(stored.refused
        ? { payload: undefined, refused: stored.refused }
        : { payload: { values: stored.values, utm: stored.utm }, customFields: await customValues(tx, delivery.workspaceId, source.id, stored) }),
    });
    return outcome.kind === "created" ? { status: "PROCESSED" } : { status: "REJECTED", errorCode: outcome.code };
  }
}

/** The visible fields as questions, with the types and options they have now. */
async function questionsOf(tx: Transaction, workspaceId: string, fields: readonly FormField[]): Promise<FormQuestion[]> {
  const custom = fields.some((field) => field.key.startsWith("custom.")) ? await formCustomFields(tx, workspaceId, "LEAD") : [];
  return fields.flatMap((field): FormQuestion[] => {
    if (field.hidden) return [];
    const common = { key: field.key, label: field.label, help: field.help, required: field.required };
    if (isFormBuiltIn(field.key)) return [{ ...common, type: builtInQuestionType[field.key], options: null, numberScale: null }];
    const known = custom.find((entry) => `custom.${entry.key}` === field.key);
    return known ? [{ ...common, type: known.type, options: known.options, numberScale: known.numberScale }] : [];
  });
}

/**
 * The workspace's own fields' values: the visitor's answers and the hidden fields' fixed ones. A field or option
 * archived since the visitor answered is left out: it is not a reason to lose the lead.
 */
async function customValues(tx: Transaction, workspaceId: string, sourceId: string, stored: { version: number; values: Record<string, CustomValue> }) {
  const [version] = await tx
    .select({ fields: versions.fields })
    .from(versions)
    .where(and(eq(versions.workspaceId, workspaceId), eq(versions.sourceId, sourceId), eq(versions.version, stored.version)));
  const fields = ((version?.fields ?? []) as FormField[]).filter((field) => field.key.startsWith("custom."));
  if (fields.length === 0) return {};
  const active = await formCustomFields(tx, workspaceId, "LEAD");
  const values: Record<string, CustomValue> = {};
  for (const field of fields) {
    const known = active.find((entry) => `custom.${entry.key}` === field.key);
    const value = field.hidden ? field.value : stored.values[field.key];
    if (!known || value === undefined || value === null) continue;
    if (known.options === null) {
      values[known.key] = value;
      continue;
    }
    const offered = new Set(known.options.map((option) => option.key));
    if (Array.isArray(value)) {
      const kept = value.filter((key) => offered.has(key));
      if (kept.length > 0) values[known.key] = kept;
    } else if (offered.has(String(value))) values[known.key] = value;
  }
  return values;
}
