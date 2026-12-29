import { Inject, Injectable } from "@nestjs/common";
import { API_KEY_RESOLVER } from "../integrations/public.js";
import { Database, Entitlements, apiError, idempotent, type Transaction } from "../platform/public.js";
import { PrincipalResolvers, principalCan, type DelegatedPrincipal, type Permission } from "../tenancy/public.js";

function assertAllowed(principal: DelegatedPrincipal, permissions: readonly Permission[]) {
  if (!permissions.every((permission) => principalCan(principal, permission))) {
    throw apiError(403, "FORBIDDEN", "This API key may not do this.");
  }
}

/**
 * Runs an owner's query or command as an API key. The key is read again in the same unit of work, so one revoked,
 * expired or narrowed since the request began stops the work and rolls it back.
 */
@Injectable()
export class KeyCommands {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(PrincipalResolvers) private readonly resolvers: PrincipalResolvers,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
  ) {}

  async read<T>(principal: DelegatedPrincipal, permission: Permission, work: (current: DelegatedPrincipal) => Promise<T>): Promise<T> {
    assertAllowed(principal, [permission]);
    return this.database.run({ workspaceId: principal.workspaceId }, async (tx) =>
      work(await this.confirm(tx, principal, permission)),
    );
  }

  /**
   * At most once per key, operation and Idempotency-Key. `permissions` are all needed, also for a repeat, which returns
   * the stored answer: an update answers with the record, so it needs the permission to read it too.
   */
  async write<T>(
    principal: DelegatedPrincipal,
    permissions: readonly [Permission, ...Permission[]],
    request: { operation: string; key: string; input: unknown; status: number },
    work: (current: DelegatedPrincipal) => Promise<T>,
  ): Promise<T> {
    assertAllowed(principal, permissions);
    return this.database.run({ workspaceId: principal.workspaceId }, async (tx) => {
      const current = await this.confirm(tx, principal, permissions[0]);
      assertAllowed(current, permissions);
      await this.entitlements.assertUnlocked(current.workspaceId);
      const result = await idempotent(
        tx,
        { scope: { kind: "API_KEY", id: current.id, workspaceId: current.workspaceId }, operation: request.operation, key: request.key, input: request.input },
        async () => ({ status: request.status, body: await work(current) }),
      );
      return result.body;
    });
  }

  private async confirm(tx: Transaction, principal: DelegatedPrincipal, permission: Permission): Promise<DelegatedPrincipal> {
    const current = await this.resolvers.reconfirm(tx, principal, API_KEY_RESOLVER, permission);
    if (current.closed?.has("api")) throw apiError(403, "FORBIDDEN", "The API is not available to this workspace.");
    return current;
  }
}
