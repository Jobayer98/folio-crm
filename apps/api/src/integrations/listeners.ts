import type { AuditActor } from "../audit/public.js";
import { defineKind, type Transaction } from "../platform/public.js";
import type { ProviderCategory } from "./registry.js";

/** A connection just made, as a listener sees it in the same transaction. */
export interface ConnectedConnection {
  workspaceId: string;
  connectionId: string;
  provider: string;
  category: ProviderCategory;
  scope: "WORKSPACE" | "PERSONAL";
  /** The member a PERSONAL connection belongs to; null for the workspace's own. */
  ownerMembershipId: string | null;
  displayName: string;
  /** The account's address, lower case, for a MAILBOX or CALENDAR provider; null otherwise. */
  address: string | null;
  /** The member who connected it. */
  actorMembershipId: string;
}

/**
 * A module that keeps its own records for connections of some providers (Communication for mailboxes, Calendar for calendars). Each call runs
 * in the transaction that connects or disconnects, so the two never disagree; throwing rolls the change back.
 */
export interface ConnectionListener {
  connected(tx: Transaction, connection: ConnectedConnection): Promise<void>;
  /** The member approved access again, so a connection that had stopped works. */
  reauthorized?(tx: Transaction, connection: { workspaceId: string; connectionId: string }): Promise<void>;
  /** `actor` is who disconnected it: a member, or the system for a deactivated owner. */
  disconnected(tx: Transaction, connection: { workspaceId: string; connectionId: string; actor: AuditActor }): Promise<void>;
}
export const ConnectionListeners = defineKind<ConnectionListener>("integration-connection-listener", { owner: "integrations" });
