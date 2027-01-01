import { ticketPriorities, type SaveBusinessHoursInput, type SaveSlaPolicyInput } from "@folio/contracts/tickets";
import { businessHours, slaPolicies } from "@folio/database/schema/support";
import { Inject, Injectable } from "@nestjs/common";
import { eq, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import { can, resolveActor, workspaceSettings, type ActorContext } from "../tenancy/public.js";
import { businessHoursChanged } from "./events.js";
import { lockSla } from "./sla-rules.js";
import { hoursChanges, targetChanges } from "./sla-changes.js";

const conflict = () => apiError(409, "VERSION_CONFLICT", "These settings changed since you loaded them. Reload and try again.");

/** The response targets and business hours of a workspace (BR-SUP-003). Folio suggests no values. */
@Injectable()
export class SlaSettings {
  constructor(@Inject(Database) private readonly database: Database) {}

  get(actor: ActorContext) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => ({ data: await read(tx, actor.workspaceId) }));
  }

  /** New targets count for tickets made, or given another priority, from now on. */
  saveTargets(actor: ActorContext, { expectedVersion, targets }: SaveSlaPolicyInput) {
    return this.save(actor, async (tx, workspaceId) => {
      const { policy } = await read(tx, workspaceId);
      if (policy.version !== expectedVersion) throw conflict();
      const changes = targetChanges(policy.targets, targets);
      if (!changes) return null;
      const version = expectedVersion + 1;
      await tx
        .insert(slaPolicies)
        .values(targets.map((target) => ({ ...target, workspaceId, version })))
        .onConflictDoUpdate({
          target: [slaPolicies.workspaceId, slaPolicies.priority],
          set: {
            firstResponseMinutes: sql`excluded.first_response_minutes`,
            resolutionMinutes: sql`excluded.resolution_minutes`,
            version: sql`excluded.version`,
            updatedAt: sql`statement_timestamp()`,
          },
        });
      return changes;
    });
  }

  /** New hours count for open tickets too, from when their clocks last started; a job works those out again. */
  saveHours(actor: ActorContext, { expectedVersion, days, holidays }: SaveBusinessHoursInput) {
    return this.save(actor, async (tx, workspaceId, membershipId) => {
      const { businessHours: current } = await read(tx, workspaceId);
      if (current.version !== expectedVersion) throw conflict();
      const changes = hoursChanges(current, { days, holidays });
      if (!changes) return null;
      const values = { days, holidays, version: expectedVersion + 1, updatedAt: sql`statement_timestamp()` };
      await tx.insert(businessHours).values({ ...values, workspaceId }).onConflictDoUpdate({ target: businessHours.workspaceId, set: values });
      await businessHoursChanged(tx, membershipId);
      return changes;
    });
  }

  /** One save at a time, by a member who may still do it. `work` answers what changed, or null for nothing. */
  private save(actor: ActorContext, work: (tx: Transaction, workspaceId: string, membershipId: string) => Promise<Record<string, unknown> | null>) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await resolveActor(tx, actor);
      if (caller.membershipId !== actor.membershipId) throw notFound();
      if (!can(caller, "sla.manage")) throw apiError(403, "FORBIDDEN", "You do not have permission to do this.");
      const { workspaceId, membershipId } = caller;
      await lockSla(tx, workspaceId);
      const changes = await work(tx, workspaceId, membershipId);
      if (changes) await append(tx, { type: "MEMBER", workspaceId, membershipId }, { action: "sla.changed", entityType: "workspace", entityId: workspaceId, changes });
      return { data: await read(tx, workspaceId) };
    });
  }
}

/** Version 0 and no values until somebody saved them. */
async function read(tx: Transaction, workspaceId: string) {
  const rows = await tx.select().from(slaPolicies).where(eq(slaPolicies.workspaceId, workspaceId));
  const [hours] = await tx.select().from(businessHours).where(eq(businessHours.workspaceId, workspaceId));
  const { timezone } = await workspaceSettings(tx, workspaceId);
  const targets = ticketPriorities.map((priority) => {
    const row = rows.find((one) => one.priority === priority);
    return { priority, firstResponseMinutes: row?.firstResponseMinutes ?? null, resolutionMinutes: row?.resolutionMinutes ?? null };
  });
  return {
    policy: { version: rows[0]?.version ?? 0, targets },
    businessHours: { version: hours?.version ?? 0, days: hours?.days ?? [], holidays: hours?.holidays ?? [] },
    timezone,
  };
}
