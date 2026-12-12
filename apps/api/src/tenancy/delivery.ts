import { Inject, Injectable } from "@nestjs/common";
import { IdentityDirectory } from "../auth/public.js";
import type { Transaction } from "../platform/public.js";
import { memberActor } from "./directory.js";

/**
 * Where to send a member's email. For delivery code in the worker only: no controller may reach it, because it shows
 * an address without asking who wants to see it.
 */
@Injectable()
export class DeliveryAddresses {
  constructor(@Inject(IdentityDirectory) private readonly identity: IdentityDirectory) {}

  /** The address of an Active member of this workspace, or null. Runs in the caller's unit of work. */
  async deliveryAddress(tx: Transaction, workspaceId: string, membershipId: string): Promise<string | null> {
    const member = await memberActor(tx, { workspaceId }, membershipId);
    return member ? this.identity.emailOf(tx, member.userId) : null;
  }
}
