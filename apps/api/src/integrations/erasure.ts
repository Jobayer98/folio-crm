import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import {
  apiKeys,
  integrationAccountRoutes as routes,
  integrationConnections as connections,
  integrationCredentials as credentialRows,
  integrationOauthStates as states,
  integrationSyncRuns as runs,
  webhookDeliveries,
  webhookSubscriptions,
} from "@folio/database/schema/integrations";
import { eq, sql } from "drizzle-orm";
import { Database, ErasurePurgers, Participants, failureCode, log, type Transaction } from "../platform/public.js";
import { Credentials } from "./credentials.js";
import { IntegrationProviders } from "./registry.js";

export const INTEGRATIONS_ERASURE = "integrations.workspace";

/** Children before parents: every table here references the connections table or the workspace only. */
const tables = [webhookDeliveries, webhookSubscriptions, apiKeys, runs, states, credentialRows, routes, connections] as const;

/**
 * Integrations' part of a workspace's erasure (BR-INT-011, AC-INT-020). First, outside any transaction, each
 * connection holding provider tokens is unsubscribed and its grant revoked; a failure is logged and never stops the
 * erasure. Then every integration row of the workspace is deleted in the runner's transaction.
 */
@Injectable()
export class IntegrationsErasure implements OnModuleInit {
  constructor(
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Database) private readonly database: Database,
    @Inject(Credentials) private readonly credentials: Credentials,
    @Inject(IntegrationProviders) private readonly providers: IntegrationProviders,
  ) {}

  onModuleInit() {
    this.participants.register(ErasurePurgers, {
      name: INTEGRATIONS_ERASURE,
      impl: {
        name: INTEGRATIONS_ERASURE,
        // Capture sources, mailbox accounts and linked calendars name connections, so their rows go first.
        after: ["acquisition.workspace", "communication.workspace", "calendar.workspace"],
        prepare: (workspaceId) => this.prepare(workspaceId), purge: (tx, workspaceId, limit) => this.purge(tx, workspaceId, limit) },
    });
  }

  /** Revocation at each provider, attempted once per connection with tokens. */
  async prepare(workspaceId: string) {
    const held = await this.database.run({ workspaceId }, async (tx) => {
      const rows = await tx
        .select({ id: connections.id, provider: connections.provider, accountId: connections.externalAccountId })
        .from(connections)
        .where(eq(connections.workspaceId, workspaceId));
      const opened = [];
      for (const row of rows) {
        const tokens = await this.credentials.open(tx, workspaceId, row.id, ["oauth.access", "oauth.refresh"]);
        if (tokens.size > 0) opened.push({ ...row, access: tokens.get("oauth.access")?.toString(), refresh: tokens.get("oauth.refresh")?.toString() });
      }
      return opened;
    });
    for (const connection of held) {
      const adapter = this.providers.registered(connection.provider)?.adapter;
      try {
        if (adapter?.subscriptions && connection.access && connection.accountId) await adapter.subscriptions.unsubscribe(connection.access, connection.accountId);
        if (adapter?.authorizer?.revoke) {
          await adapter.authorizer.revoke({
            ...(connection.access ? { accessToken: connection.access } : {}),
            ...(connection.refresh ? { refreshToken: connection.refresh } : {}),
          });
        }
      } catch (error) {
        log.error("Revocation during erasure failed; the erasure continues.", { errorCode: failureCode(error) });
      }
    }
  }

  /** Deletes up to `limit` of the workspace's integration rows, children first, and returns how many. */
  async purge(tx: Transaction, workspaceId: string, limit: number) {
    let removed = 0;
    for (const table of tables) {
      if (removed >= limit) break;
      // Row addresses, so a table keyed by several columns batches the same way as the others.
      const deleted = await tx.execute(
        sql`delete from ${table} where ctid = any(array(select ctid from ${table} where workspace_id = ${workspaceId} limit ${limit - removed}))`,
      );
      removed += deleted.rowCount ?? 0;
    }
    return removed;
  }
}

