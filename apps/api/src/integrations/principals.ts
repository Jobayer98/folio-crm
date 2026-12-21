import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { integrationConnections as connections } from "@folio/database/schema/integrations";
import { and, eq } from "drizzle-orm";
import { apiError, type Transaction } from "../platform/public.js";
import { PrincipalResolvers, delegablePermissions, type DelegatedPrincipal, type Permission } from "../tenancy/public.js";

export const CONNECTION_RESOLVER = "integrations.connection";

/**
 * A connection as the principal that acts for it (BR-INT-006): its frozen ceiling, never more than the delegable list,
 * and no visibility. Only a receiving connection (ACTIVE or ERROR) is a principal; anything else is revoked.
 */
@Injectable()
export class ConnectionPrincipals implements OnModuleInit {
  constructor(@Inject(PrincipalResolvers) private readonly resolvers: PrincipalResolvers) {}

  onModuleInit() {
    this.resolvers.register({ name: CONNECTION_RESOLVER, kind: "INTEGRATION", reconfirm: (tx, principal) => this.load(tx, principal.workspaceId, principal.id) });
  }

  /** `principalFor`: the connection as an INTEGRATION principal, read in the caller's unit of work, or 403. */
  async principalFor(tx: Transaction, workspaceId: string, connectionId: string): Promise<DelegatedPrincipal> {
    const principal = await this.load(tx, workspaceId, connectionId);
    if (!principal) throw apiError(403, "PRINCIPAL_REVOKED", "This integration can no longer act in the workspace.");
    return principal;
  }

  private async load(tx: Transaction, workspaceId: string, connectionId: string): Promise<DelegatedPrincipal | null> {
    const [row] = await tx
      .select({ status: connections.status, ceiling: connections.ceiling, displayName: connections.displayName })
      .from(connections)
      .where(and(eq(connections.workspaceId, workspaceId), eq(connections.id, connectionId)));
    if (!row || (row.status !== "ACTIVE" && row.status !== "ERROR")) return null;
    const ceiling = row.ceiling.filter((permission): permission is Permission => delegablePermissions.has(permission as Permission));
    return { kind: "INTEGRATION", workspaceId, id: connectionId, source: "CONNECTION", ceiling: new Set(ceiling), visibility: "NONE", label: row.displayName };
  }
}
