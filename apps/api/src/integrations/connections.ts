import { Inject, Injectable } from "@nestjs/common";
import { attentionStatuses, type ListConnectionsQuery } from "@folio/contracts/integrations";
import { integrationConnections as connections } from "@folio/database/schema/integrations";
import { and, desc, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { Database, InboundLedger, notFound, type Transaction } from "../platform/public.js";
import { MemberDirectory, type ActorContext } from "../tenancy/public.js";
import { decodeCursor, encodeCursor, microseconds } from "./cursor.js";
import { IntegrationProviders } from "./registry.js";
import type {
  IntegrationConnection,
  IntegrationConnectionDetail,
  IntegrationConnectionListResponse,
  IntegrationConnectionResponse,
  IntegrationProviderListResponse,
} from "./types.js";

const iso = (value: Date | null) => (value ? value.toISOString() : null);

// The listed columns. Credentials live in another table and are never read here (BR-INT-008).
const columns = {
  id: connections.id,
  provider: connections.provider,
  displayName: connections.displayName,
  scope: connections.scope,
  status: connections.status,
  statusReason: connections.statusReason,
  externalAccountName: connections.externalAccountName,
  lastSuccessAt: connections.lastSuccessAt,
  lastErrorAt: connections.lastErrorAt,
  lastErrorCode: connections.lastErrorCode,
  createdByMembershipId: connections.createdByMembershipId,
  createdAt: connections.createdAt,
  version: connections.version,
};
interface Row {
  id: string;
  provider: string;
  displayName: string;
  scope: "WORKSPACE" | "PERSONAL";
  status: string;
  statusReason: string | null;
  externalAccountName: string | null;
  lastSuccessAt: Date | null;
  lastErrorAt: Date | null;
  lastErrorCode: string | null;
  createdByMembershipId: string;
  createdAt: Date;
  version: number;
}

/** Reading a workspace's connections and the providers it may connect. Authorization is the pipeline's (BR-INT-002). */
@Injectable()
export class Connections {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(IntegrationProviders) private readonly providers: IntegrationProviders,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(InboundLedger) private readonly ledger: InboundLedger,
  ) {}

  async providerList(actor: ActorContext): Promise<IntegrationProviderListResponse> {
    const counts = await this.database.run({ workspaceId: actor.workspaceId }, (tx) =>
      tx
        .select({
          provider: connections.provider,
          connections: sql<number>`count(*)::int`,
          attention: sql<number>`(count(*) filter (where ${inArray(connections.status, [...attentionStatuses])}))::int`,
        })
        .from(connections)
        .where(and(eq(connections.workspaceId, actor.workspaceId), ne(connections.status, "REVOKED")))
        .groupBy(connections.provider),
    );
    const byProvider = new Map(counts.map((row) => [row.provider, row]));
    return {
      data: (await this.providers.enabled()).map((descriptor) => ({
        code: descriptor.code,
        name: descriptor.name,
        category: descriptor.category,
        authKind: descriptor.authKind,
        capabilities: [...descriptor.capabilities],
        connectionCount: byProvider.get(descriptor.code)?.connections ?? 0,
        attentionCount: byProvider.get(descriptor.code)?.attention ?? 0,
      })),
    };
  }

  async list(actor: ActorContext, query: ListConnectionsQuery): Promise<IntegrationConnectionListResponse> {
    const limit = query.limit ?? 25;
    const filter = JSON.stringify([query.provider ?? null, query.status ?? null]);
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, filter) : undefined;
    // Newest first: rows before the cursor's (created, id).
    const before: SQL | undefined = position
      ? or(
          sql`${connections.createdAt} < ${position.at}::timestamptz`,
          and(sql`${connections.createdAt} = ${position.at}::timestamptz`, sql`${connections.id} < ${position.id}::uuid`),
        )
      : undefined;
    const rows = (await this.database.run({ workspaceId: actor.workspaceId }, (tx) =>
      tx
        .select({ ...columns, position: microseconds(connections.createdAt) })
        .from(connections)
        .where(
          and(
            eq(connections.workspaceId, actor.workspaceId),
            query.provider ? eq(connections.provider, query.provider) : undefined,
            query.status ? eq(connections.status, query.status) : undefined,
            before,
          ),
        )
        .orderBy(desc(connections.createdAt), desc(connections.id))
        .limit(limit + 1),
    )) as Array<Row & { position: string }>;
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: await this.views(actor, page),
      nextCursor: rows.length > limit && last ? encodeCursor(actor.workspaceId, filter, { at: last.position, id: last.id }) : null,
    };
  }

  async get(actor: ActorContext, connectionId: string): Promise<IntegrationConnectionResponse> {
    const { row, last24Hours } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [found] = await tx
        .select({
          ...columns,
          externalAccountId: connections.externalAccountId,
          grantedScopes: connections.grantedScopes,
          ceiling: connections.ceiling,
          intakePublicId: connections.intakePublicId,
          revokedAt: connections.revokedAt,
        })
        .from(connections)
        .where(and(eq(connections.workspaceId, actor.workspaceId), eq(connections.id, connectionId)));
      // The page's health line: the ledger's counts for this connection over the last day.
      const counts = found ? await this.ledger.summary(tx, connectionId, new Date(Date.now() - 86_400_000)) : null;
      return { row: found, last24Hours: counts };
    });
    if (!row || !last24Hours) throw notFound();
    const [view] = await this.views(actor, [row]);
    if (!view) throw notFound();
    const detail: IntegrationConnectionDetail = {
      ...view,
      authKind: this.providers.find(row.provider)?.authKind ?? "SHARED_SECRET",
      externalAccountId: row.externalAccountId,
      grantedScopes: row.grantedScopes,
      ceiling: row.ceiling,
      // A revoked connection receives nothing, so it shows no address.
      intakePath: row.intakePublicId && row.status !== "REVOKED" ? `/hooks/c/${row.intakePublicId}` : null,
      revokedAt: iso(row.revokedAt),
      last24Hours: {
        received: last24Hours.RECEIVED + last24Hours.PROCESSED + last24Hours.REJECTED + last24Hours.FAILED,
        processed: last24Hours.PROCESSED,
        rejected: last24Hours.REJECTED,
        failed: last24Hours.FAILED,
      },
    };
    return { data: detail };
  }

  /** The listed shape, with each creator's current name; a deactivated creator is still named (BR-INT-007). */
  private async views(actor: ActorContext, rows: readonly Row[]): Promise<IntegrationConnection[]> {
    const creators = await this.members.describeMembers(actor, rows.map((row) => row.createdByMembershipId));
    return rows.map((row) => this.view(row, creators.get(row.createdByMembershipId)?.name ?? "Unknown member"));
  }

  private view(row: Row, creatorName: string): IntegrationConnection {
    return {
      id: row.id,
      provider: row.provider,
      // A provider removed from the code keeps its connections readable under its code.
      providerName: this.providers.find(row.provider)?.name ?? row.provider,
      displayName: row.displayName,
      scope: row.scope,
      status: row.status,
      statusReason: row.statusReason,
      externalAccountName: row.externalAccountName,
      lastSuccessAt: iso(row.lastSuccessAt),
      lastErrorAt: iso(row.lastErrorAt),
      lastErrorCode: row.lastErrorCode,
      createdBy: { membershipId: row.createdByMembershipId, name: creatorName },
      createdAt: row.createdAt.toISOString(),
      version: row.version,
    };
  }
}

/**
 * A connection as another context needs it, read in the caller's unit of work under the workspace's RLS: its provider,
 * status and display name, or undefined when the workspace has no such connection.
 */
export async function connectionSummary(tx: Transaction, workspaceId: string, connectionId: string) {
  const [row] = await tx
    .select({ id: connections.id, provider: connections.provider, status: connections.status, displayName: connections.displayName })
    .from(connections)
    .where(and(eq(connections.workspaceId, workspaceId), eq(connections.id, connectionId)));
  return row;
}

/** Health of some connections, for the module that shows them (Conversations' mailboxes, Calendar's calendars); unknown IDs are left out. */
export async function connectionStates(tx: Transaction, workspaceId: string, connectionIds: readonly string[]) {
  if (connectionIds.length === 0) return new Map<string, ConnectionState>();
  const rows = await tx
    .select({
      id: connections.id,
      provider: connections.provider,
      status: connections.status,
      statusReason: connections.statusReason,
      externalAccountId: connections.externalAccountId,
      lastSuccessAt: connections.lastSuccessAt,
      lastErrorCode: connections.lastErrorCode,
      version: connections.version,
    })
    .from(connections)
    .where(and(eq(connections.workspaceId, workspaceId), inArray(connections.id, [...connectionIds])));
  return new Map<string, ConnectionState>(rows.map((row) => [row.id, row]));
}
export interface ConnectionState {
  id: string;
  provider: string;
  status: string;
  statusReason: string | null;
  externalAccountId: string | null;
  lastSuccessAt: Date | null;
  lastErrorCode: string | null;
  version: number;
}
