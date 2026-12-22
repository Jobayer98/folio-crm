import { randomUUID } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { automationRules, type PauseReason } from "@folio/database/schema/automation";
import { and, asc, eq, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { NotificationFanout } from "../notifications/public.js";
import { EventHandlers, type StoredEvent, type Transaction } from "../platform/public.js";
import { isAdministrator, memberActor, membersWithPermission, membershipDeactivatedEvent, membershipRoleChangedEvent } from "../tenancy/public.js";

export const RULE_ENTITY = "automation-rule";

/** Rules that stop by themselves: every pause is audited and told to the rule's author and to whoever manages rules. */
@Injectable()
export class RulePausing implements OnModuleInit {
  constructor(
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(NotificationFanout) private readonly notifications: NotificationFanout,
  ) {}

  onModuleInit() {
    const handle = (tx: Transaction, event: StoredEvent) => this.authorChanged(tx, event);
    this.handlers.register({ name: "automation.author-deactivated", ...membershipDeactivatedEvent, handle });
    this.handlers.register({ name: "automation.author-role-changed", ...membershipRoleChangedEvent, handle });
  }

  /** Pauses an active rule in the caller's unit of work. With `version`, only while that is still the rule's version. */
  async pause(tx: Transaction, workspaceId: string, ruleId: string, reason: Exclude<PauseReason, "MEMBER">, version?: number): Promise<void> {
    const [rule] = await tx
      .update(automationRules)
      .set({ status: "PAUSED", pauseReason: reason, version: sql`${automationRules.version} + 1`, updatedAt: sql`statement_timestamp()` })
      .where(
        and(
          eq(automationRules.workspaceId, workspaceId),
          eq(automationRules.id, ruleId),
          eq(automationRules.status, "ACTIVE"),
          version === undefined ? undefined : eq(automationRules.currentVersion, version),
        ),
      )
      .returning({ author: automationRules.authorMembershipId, name: automationRules.name });
    if (!rule) return;
    await append(tx, { type: "SYSTEM", workspaceId }, { action: "automation-rule.paused", entityType: RULE_ENTITY, entityId: ruleId, changes: { name: rule.name, reason } });
    await this.notifications.notify(
      tx,
      { workspaceId, eventId: randomUUID(), actorKind: "SYSTEM", actorId: null },
      { kind: "AUTOMATION_PAUSED", recipients: [rule.author, ...(await membersWithPermission(tx, workspaceId, "automation.manage"))], subject: { type: RULE_ENTITY, id: ruleId } },
    );
  }

  /** BR-AUT-007: the active rules of a member who is no longer an active Owner or Admin. Reads the member as they are now. */
  private async authorChanged(tx: Transaction, event: StoredEvent) {
    const { membershipId } = (event.payload ?? {}) as { membershipId?: unknown };
    if (!event.workspaceId || typeof membershipId !== "string") return;
    const member = await memberActor(tx, { workspaceId: event.workspaceId }, membershipId);
    if (member && isAdministrator(member)) return;
    const rules = await tx
      .select({ id: automationRules.id })
      .from(automationRules)
      .where(and(eq(automationRules.workspaceId, event.workspaceId), eq(automationRules.authorMembershipId, membershipId), eq(automationRules.status, "ACTIVE")))
      .orderBy(asc(automationRules.id))
      .for("update");
    for (const rule of rules) await this.pause(tx, event.workspaceId, rule.id, "AUTHOR_INACTIVE");
  }
}
