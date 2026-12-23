import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { applyMapping, type MappingRule, type RejectionCode } from "@folio/contracts/acquisition";
import { normalizePhone } from "@folio/contracts/customers";
import {
  captureFieldMappings as mappings,
  captureSources as sources,
  leadSubmissions as submissions,
} from "@folio/database/schema/acquisition";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { duplicateContactIds } from "../customers/public.js";
import { ConnectionPrincipals, Deliveries, deliveryReceived, type NormalizedNotice } from "../integrations/public.js";
import { LeadInputInvalid, LeadRouting, LeadPermissionMissing, createFromIntegration, duplicateLeadIds } from "../leads/public.js";
import { EventHandlers, type StoredEvent, type Transaction } from "../platform/public.js";
import { eventActorOf, isActiveMember, workspaceSettings, type DelegatedPrincipal } from "../tenancy/public.js";
import { leadCaptured } from "./events.js";

/** The handler's stored name and the consumer Integrations hands lead-source deliveries to. */
export const LEAD_CAPTURE = "acquisition.lead-capture";
/** BR-ACQ attention: more than half of the last 20 submissions rejected (Acquisition §F). */
const REJECTS_WINDOW = 20;

type SourceRow = typeof sources.$inferSelect;
type Insert = typeof submissions.$inferInsert;
/** What one notice came to: a submission's outcome, or a reason recorded only on the ledger. */
export type NoticeOutcome = { kind: "created" } | { kind: "rejected"; code: string };

/** One submission of a source, however it arrived. */
export interface IncomingSubmission {
  deliveryId: string;
  externalId: string;
  receivedAt: Date;
  /** What the mapping reads; absent when what arrived was not a JSON object. */
  payload: Record<string, unknown> | undefined;
  /** The mapping version that reads it. */
  mappingVersion: number;
  customFields?: Record<string, unknown>;
  /** A form's facts: the version shown and the visitor's consent. */
  recorded?: Pick<Insert, "formVersion" | "consentGiven">;
  /** Why it makes no lead whatever it holds. */
  refused?: RejectionCode;
}

/** A Leads refusal of a field, in the closed list of rejection codes (Acquisition §11). */
function rejectionFor(error: LeadInputInvalid, input: Record<string, unknown>): { code: RejectionCode; field: string } {
  switch (error.field) {
    case "lastName":
      return { code: input.lastName ? "FIELD_TOO_LONG" : "LAST_NAME_MISSING", field: "lastName" };
    case "emailOrPhone":
      return { code: "EMAIL_OR_PHONE_MISSING", field: "emailOrPhone" };
    case "email":
      return { code: "EMAIL_INVALID", field: "email" };
    case "phone":
      return { code: "PHONE_INVALID", field: "phone" };
    default:
      return { code: "FIELD_TOO_LONG", field: /^[A-Za-z][A-Za-z.]{0,63}$/.test(error.field) ? error.field : "body" };
  }
}

/**
 * Turns each verified lead-source delivery into at most one lead per submission (Acquisition §H, BR-ACQ-004 to 010),
 * all in the event's unit of work: the submission, the lead, its audit entry and the ledger outcome commit together. A
 * repeat finds the submission and adds nothing; a concurrent one hits the unique key, and its retry finds it.
 */
@Injectable()
export class LeadCapture implements OnModuleInit {
  constructor(
    @Inject(Deliveries) private readonly deliveries: Deliveries,
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(ConnectionPrincipals) private readonly principals: ConnectionPrincipals,
    @Inject(LeadRouting) private readonly routing: LeadRouting,
  ) {}

  onModuleInit() {
    this.deliveries.registerConsumer("lead-source", LEAD_CAPTURE);
    this.handlers.register({ name: LEAD_CAPTURE, ...deliveryReceived, handle: (tx, event) => this.handle(tx, event) });
  }

  async handle(tx: Transaction, event: StoredEvent) {
    const { deliveryId, connectionId, capability } = event.payload as { deliveryId: string; connectionId: string; capability?: string };
    // Every capability's deliveries share the event; a mailbox notice is Conversations'.
    if (capability !== undefined && capability !== "lead-source") return;
    const workspaceId = event.workspaceId;
    if (!workspaceId) throw new Error("A delivery event always belongs to a workspace.");
    const notices = await this.deliveries.notices(tx, deliveryId);
    if (notices.length === 0) {
      // The payload is gone (past its retention) or the row was never routed: nothing can be read.
      await this.deliveries.completeDelivery(tx, deliveryId, { status: "REJECTED", errorCode: "PAYLOAD_MISSING" });
      return;
    }
    const principal = await this.principals.principalFor(tx, workspaceId, connectionId);
    const outcomes: NoticeOutcome[] = [];
    for (const notice of notices) outcomes.push(await this.capture(tx, principal, deliveryId, connectionId, notice));
    const rejected = outcomes.filter((outcome): outcome is { kind: "rejected"; code: string } => outcome.kind === "rejected");
    await this.deliveries.completeDelivery(
      tx,
      deliveryId,
      rejected.length === outcomes.length ? { status: "REJECTED", errorCode: rejected[0]?.code ?? "REJECTED" } : { status: "PROCESSED" },
    );
  }

  private async capture(tx: Transaction, principal: DelegatedPrincipal, deliveryId: string, connectionId: string, notice: NormalizedNotice): Promise<NoticeOutcome> {
    const workspaceId = principal.workspaceId;
    const source = await this.findSource(tx, workspaceId, connectionId, notice.externalChildId ?? null);
    if (!source) return { kind: "rejected", code: "SOURCE_NOT_CONFIGURED" };
    if (source.status !== "ACTIVE" || source.currentMappingVersion === null) return { kind: "rejected", code: "SOURCE_NOT_ACTIVE" };
    return this.record(tx, principal, source, {
      deliveryId,
      externalId: notice.externalObjectId,
      receivedAt: new Date(notice.occurredAt),
      payload: notice.payload,
      mappingVersion: source.currentMappingVersion,
    });
  }

  /**
   * Turns one submission of `source` into a lead, or records why not, in the caller's unit of work. The principal is
   * the source's: its connection, or the form itself.
   */
  async record(tx: Transaction, principal: DelegatedPrincipal, source: SourceRow, incoming: IncomingSubmission): Promise<NoticeOutcome> {
    const workspaceId = principal.workspaceId;
    // BR-ACQ-005: the same submission again, by repeat, replay or backfill, changes nothing.
    const [seen] = await tx
      .select({ outcome: submissions.outcome, code: submissions.rejectionCode })
      .from(submissions)
      .where(and(eq(submissions.workspaceId, workspaceId), eq(submissions.sourceId, source.id), eq(submissions.externalSubmissionId, incoming.externalId)));
    if (seen) return seen.outcome === "CREATED" ? { kind: "created" } : { kind: "rejected", code: seen.code ?? "REJECTED" };

    const base: Insert = {
      workspaceId,
      sourceId: source.id,
      deliveryId: incoming.deliveryId,
      externalSubmissionId: incoming.externalId,
      receivedAt: incoming.receivedAt,
      outcome: "REJECTED",
      ownerApplied: "UNASSIGNED",
      ...incoming.recorded,
    };
    const reject = async (code: RejectionCode, field: string | null, extra: Partial<Insert> = {}): Promise<NoticeOutcome> => {
      await tx.insert(submissions).values({ ...base, ...extra, outcome: "REJECTED", rejectionCode: code, rejectionField: field });
      await this.reviewRejects(tx, source);
      return { kind: "rejected", code };
    };
    if (incoming.refused) return reject(incoming.refused, null);
    if (!incoming.payload) return reject("PAYLOAD_NOT_JSON", null);

    const [mapping] = await tx
      .select({ rules: mappings.rules })
      .from(mappings)
      .where(and(eq(mappings.workspaceId, workspaceId), eq(mappings.sourceId, source.id), eq(mappings.version, incoming.mappingVersion)));
    if (!mapping) throw new Error("A submission names a saved mapping version.");
    const region = (await workspaceSettings(tx, workspaceId)).defaultPhoneRegion;
    const mapped = applyMapping(mapping.rules as MappingRule[], incoming.payload, region);
    const fields = mapped.fields;
    const recorded: Partial<Insert> = {
      mappingVersion: incoming.mappingVersion,
      submittedAt: fields.submittedAt ? new Date(fields.submittedAt) : null,
      attribution: fields.attribution,
      consentTextRef: fields.consentTextRef ?? null,
    };
    const first = mapped.errors[0];
    if (first) return reject(first.code, first.target, recorded);

    // BR-ACQ-006: the default owner if still active; otherwise unassigned, and the source asks for a new one.
    let owner: string | null = null;
    let ownerApplied: Insert["ownerApplied"] = "UNASSIGNED";
    if (source.defaultOwnerMembershipId) {
      if (await isActiveMember(tx, principal, source.defaultOwnerMembershipId)) {
        owner = source.defaultOwnerMembershipId;
        ownerApplied = "DEFAULT_OWNER";
      } else {
        ownerApplied = "UNASSIGNED_INACTIVE_OWNER";
        await tx
          .update(sources)
          .set({ attentionCode: "ASSIGNEE_INACTIVE" })
          .where(and(eq(sources.workspaceId, workspaceId), eq(sources.id, source.id)));
      }
    }
    const input = {
      firstName: fields.firstName,
      lastName: fields.lastName,
      companyName: fields.companyName,
      email: fields.email,
      phone: fields.phone,
      source: source.leadSource,
      customFields: incoming.customFields,
    };
    // BR-ACQ-007: matches are looked up before the lead exists, noted, and never merged.
    const phone = fields.phone ? normalizePhone(fields.phone, region) : null;
    const match = { normalizedEmail: fields.email?.toLowerCase(), e164Phone: phone?.ok && phone.e164 ? phone.e164 : undefined };
    const duplicateLeads = await duplicateLeadIds(tx, workspaceId, match);
    const duplicateContacts = await duplicateContactIds(tx, workspaceId, match);
    let leadId: string;
    let routingRuleId: string | null = null;
    try {
      const created = await createFromIntegration(tx, principal, input, source.ownerSetting === "ROUTING" ? this.routing : owner);
      leadId = created.leadId;
      if (created.routed?.ownerMembershipId) {
        ownerApplied = "ROUTED";
        routingRuleId = created.routed.ruleId;
      }
    } catch (error) {
      if (error instanceof LeadInputInvalid) {
        const { code, field } = rejectionFor(error, input);
        return reject(code, field, { ...recorded, ownerApplied });
      }
      // The connection may not create (or assign) leads: nothing is recorded on the source, so that a replay after the
      // ceiling is widened can still create the lead.
      if (error instanceof LeadPermissionMissing) return { kind: "rejected", code: "PERMISSION_MISSING" };
      throw error;
    }
    const [submission] = await tx
      .insert(submissions)
      .values({
        ...base,
        ...recorded,
        outcome: "CREATED",
        leadId,
        ownerApplied,
        routingRuleId,
        duplicateLeadIds: duplicateLeads,
        duplicateContactIds: duplicateContacts,
      })
      .returning({ id: submissions.id });
    if (!submission) throw new Error("Insert returned no row.");
    await leadCaptured(tx, { submissionId: submission.id, leadId, sourceId: source.id }, eventActorOf(principal));
    await this.reviewRejects(tx, source);
    return { kind: "created" };
  }

  /** The live source for the connection (and form); an archived one only says the source is not active. */
  private async findSource(tx: Transaction, workspaceId: string, connectionId: string, formId: string | null): Promise<SourceRow | null> {
    const rows = await tx
      .select()
      .from(sources)
      .where(
        and(
          eq(sources.workspaceId, workspaceId),
          eq(sources.connectionId, connectionId),
          formId === null ? isNull(sources.externalFormId) : eq(sources.externalFormId, formId),
        ),
      )
      .orderBy(sql`${sources.status} = 'ARCHIVED'`, desc(sources.createdAt))
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * `MAPPING_REJECTS` when more than half of the last 20 submissions were rejected, cleared when no longer so. An
   * inactive owner's attention takes precedence and is cleared only by choosing another owner. Suspected spam and
   * missing consent say nothing about the mapping, so they do not count.
   */
  private async reviewRejects(tx: Transaction, source: SourceRow) {
    const [row] = await tx.execute<{ rejected: number }>(sql`
      select count(*) filter (where outcome = 'REJECTED' and rejection_code not in ('SPAM_SUSPECTED', 'CONSENT_MISSING'))::int as rejected
      from (select outcome, rejection_code from ${submissions}
            where workspace_id = ${source.workspaceId} and source_id = ${source.id}
            order by received_at desc, id desc limit ${REJECTS_WINDOW}) recent`).then((result) => result.rows);
    const failing = (row?.rejected ?? 0) * 2 > REJECTS_WINDOW;
    const scope = and(eq(sources.workspaceId, source.workspaceId), eq(sources.id, source.id));
    if (failing) {
      await tx.update(sources).set({ attentionCode: "MAPPING_REJECTS" }).where(and(scope, isNull(sources.attentionCode)));
    } else {
      await tx.update(sources).set({ attentionCode: null }).where(and(scope, eq(sources.attentionCode, "MAPPING_REJECTS")));
    }
  }
}
