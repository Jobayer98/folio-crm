import { Inject, Injectable } from "@nestjs/common";
import type { ListSourceSubmissionsQuery } from "@folio/contracts/acquisition";
import { captureSources as sources, leadSubmissions as submissions } from "@folio/database/schema/acquisition";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { summaries as customerSummaries } from "../customers/public.js";
import { IntegrationProviders, connectionSummary } from "../integrations/public.js";
import { assertVisible, summaries as leadSummaries } from "../leads/public.js";
import { Database, notFound } from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";
import { decodeCursor, encodeCursor, microseconds } from "./cursor.js";
import type { CapturedRecord, LeadCaptureHistoryResponse, LeadSubmissionListResponse } from "./types.js";

type Summary = { id: string; restricted: true } | { id: string; restricted: false; name: string };
const visible = (found: Map<string, Summary>): CapturedRecord[] =>
  [...found.values()].flatMap((entry) => (entry.restricted ? [] : [{ id: entry.id, name: entry.name }]));

/**
 * What submissions came to (Acquisition §G): a source's list for Owners and Admins, and a lead's capture history for
 * anyone who can see the lead. Submitted values are never stored, so never shown; duplicates are filtered by the
 * caller's visibility at read (BR-ACQ-007).
 */
@Injectable()
export class Submissions {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(IntegrationProviders) private readonly providers: IntegrationProviders,
  ) {}

  /** `listSourceSubmissions`: newest first; the cursor is bound to the source and the outcome filter. */
  async forSource(actor: ActorContext, sourceId: string, query: ListSourceSubmissionsQuery): Promise<LeadSubmissionListResponse> {
    const limit = query.limit ?? 25;
    const filter = `${sourceId}|${query.outcome ?? ""}`;
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, filter) : undefined;
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [source] = await tx.select({ id: sources.id }).from(sources).where(and(eq(sources.workspaceId, actor.workspaceId), eq(sources.id, sourceId)));
      if (!source) throw notFound();
      const conditions: SQL[] = [eq(submissions.workspaceId, actor.workspaceId), eq(submissions.sourceId, sourceId)];
      if (query.outcome) conditions.push(eq(submissions.outcome, query.outcome));
      if (position) conditions.push(sql`(${submissions.receivedAt}, ${submissions.id}) < (${position.at}::timestamptz, ${position.id}::uuid)`);
      const rows = await tx
        .select({ row: submissions, position: microseconds(submissions.receivedAt) })
        .from(submissions)
        .where(and(...conditions))
        .orderBy(desc(submissions.receivedAt), desc(submissions.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      const leadIds = page.flatMap((entry) => [...(entry.row.leadId ? [entry.row.leadId] : []), ...entry.row.duplicateLeadIds]);
      const leads = await leadSummaries(tx, actor, leadIds);
      const contacts = (await customerSummaries(tx, actor, { contactIds: page.flatMap((entry) => entry.row.duplicateContactIds) })).contacts;
      const seen = (id: string, from: Map<string, Summary>) => from.get(id)?.restricted === false;
      const last = page.at(-1);
      return {
        data: page.map(({ row }) => {
          const lead = row.leadId ? leads.get(row.leadId) : undefined;
          return {
            id: row.id,
            receivedAt: row.receivedAt.toISOString(),
            submittedAt: row.submittedAt?.toISOString() ?? null,
            outcome: row.outcome,
            leadId: row.leadId,
            leadName: lead && !lead.restricted ? lead.name : null,
            rejectionCode: row.rejectionCode,
            rejectionField: row.rejectionField,
            ownerApplied: row.ownerApplied,
            routingRuleId: row.routingRuleId,
            mappingVersion: row.mappingVersion,
            formVersion: row.formVersion,
            consentGiven: row.consentGiven,
            attribution: row.attribution as Record<string, string>,
            isTest: row.isTest,
            duplicateCount:
              row.duplicateLeadIds.filter((id) => seen(id, leads)).length + row.duplicateContactIds.filter((id) => seen(id, contacts)).length,
          };
        }),
        nextCursor: rows.length > limit && last ? encodeCursor(actor.workspaceId, filter, { at: last.position, id: last.row.id }) : null,
      };
    });
  }

  /** `listLeadSubmissions`: how a lead arrived, newest first; 404 unless the caller can see the lead (BR-ACQ-012). */
  async forLead(actor: ActorContext, leadId: string): Promise<LeadCaptureHistoryResponse> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      await assertVisible(tx, actor, [leadId]);
      const rows = await tx
        .select({ row: submissions, sourceName: sources.displayName, connectionId: sources.connectionId })
        .from(submissions)
        .innerJoin(sources, and(eq(sources.workspaceId, submissions.workspaceId), eq(sources.id, submissions.sourceId)))
        .where(and(eq(submissions.workspaceId, actor.workspaceId), eq(submissions.leadId, leadId)))
        .orderBy(desc(submissions.receivedAt), desc(submissions.id));
      const providerNames = new Map<string, string>();
      for (const connectionId of new Set(rows.flatMap((entry) => (entry.connectionId ? [entry.connectionId] : [])))) {
        const connection = await connectionSummary(tx, actor.workspaceId, connectionId);
        providerNames.set(connectionId, (connection && this.providers.find(connection.provider)?.name) ?? "Integration");
      }
      const data = [];
      for (const { row, sourceName, connectionId } of rows) {
        const leads = await leadSummaries(tx, actor, row.duplicateLeadIds);
        const contacts = (await customerSummaries(tx, actor, { contactIds: row.duplicateContactIds })).contacts;
        data.push({
          id: row.id,
          sourceName,
          providerName: connectionId ? (providerNames.get(connectionId) ?? "Integration") : "Web form",
          receivedAt: row.receivedAt.toISOString(),
          submittedAt: row.submittedAt?.toISOString() ?? null,
          attribution: row.attribution as Record<string, string>,
          isTest: row.isTest,
          duplicateLeads: visible(leads),
          duplicateContacts: visible(contacts),
        });
      }
      return { data };
    });
  }
}
