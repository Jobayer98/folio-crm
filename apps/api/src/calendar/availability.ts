import type { SetAvailabilityInput, WorkingHours } from "@folio/contracts/calendar";
import { availability } from "@folio/database/schema/calendar";
import { Inject, Injectable } from "@nestjs/common";
import { and, asc, eq, sql } from "drizzle-orm";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import { can, resolveActor, workspaceSettings, type ActorContext } from "../tenancy/public.js";

/** Each member's own working hours. Nobody reads or sets another member's here. */
@Injectable()
export class Availability {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** None until the member saves some; the zone is then the workspace's. */
  async get(actor: ActorContext) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const rows = await tx.select().from(availability).where(this.own(actor)).orderBy(asc(availability.weekday), asc(availability.startMinute));
      const hours: WorkingHours[] = rows.map(({ weekday, startMinute, endMinute }) => ({ weekday, startMinute, endMinute }));
      return { data: { timeZone: rows[0]?.timeZone ?? (await workspaceSettings(tx, actor.workspaceId)).timezone, hours } };
    });
  }

  /** Replaces the whole week. Two saves at once run after each other, so the week is never a mix of both. */
  async set(actor: ActorContext, input: SetAvailabilityInput) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await resolveActor(tx, actor);
      if (caller.membershipId !== actor.membershipId) throw notFound();
      if (!can(caller, "meetings.write")) throw apiError(403, "FORBIDDEN", "You do not have permission to do this.");
      await this.replace(tx, caller, input);
    });
    return this.get(actor);
  }

  private async replace(tx: Transaction, caller: ActorContext, input: SetAvailabilityInput) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`calendar:availability:${caller.membershipId}`}, 0))`);
    await tx.delete(availability).where(this.own(caller));
    if (input.hours.length === 0) return;
    await tx.insert(availability).values(input.hours.map((stretch) => ({ workspaceId: caller.workspaceId, membershipId: caller.membershipId, timeZone: input.timeZone, ...stretch })));
  }

  private own(actor: ActorContext) {
    return and(eq(availability.workspaceId, actor.workspaceId), eq(availability.membershipId, actor.membershipId));
  }
}
