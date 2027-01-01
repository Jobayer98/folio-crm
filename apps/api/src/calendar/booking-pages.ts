import { createHash, randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { SaveBookingPageInput } from "@folio/contracts/booking";
import { bookingAddresses, bookingPages } from "@folio/database/schema/calendar";
import { Inject, Injectable } from "@nestjs/common";
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import { append, type AuditActor } from "../audit/public.js";
import { webOrigin } from "../auth/public.js";
import { ensureOption } from "../customization/public.js";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import { MemberDirectory, can, ledTeamNames, ledTeams, resolveActor, teamExists, teamNames, workspaceSettings, type ActorContext } from "../tenancy/public.js";
import { hostsOf, withHours, type BookingPageRow } from "./booking-hosts.js";
import { addressCandidate, saveAction, storedTypes } from "./booking-rules.js";
import type { BookingPage, BookingPageListResponse, BookingPageResponse } from "./types.js";

const ADDRESS_ATTEMPTS = 5;

/** The lead source of who booked a time without being known. A workspace may rename it. */
export const BOOKING_SOURCE = { key: "BOOKING_PAGE", label: "Booking page" } as const;
export const bookingSource = (tx: Transaction, workspaceId: string, by: AuditActor) => ensureOption(tx, workspaceId, "LEAD_SOURCE", BOOKING_SOURCE, by);

/** What a page is found by. The guard makes the same hash from a visitor's address. */
export const publicHash = (workspaceSlug: string, pageSlug: string) => createHash("sha256").update(`${workspaceSlug}/${pageSlug}`).digest();

const forbidden = (message = "You do not have permission to do this.") => apiError(403, "FORBIDDEN", message);
const random = () => BigInt(`0x${randomBytes(8).toString("hex")}`).toString(36).padStart(12, "0");

interface Described {
  row: BookingPageRow;
  hasHours: boolean;
}

/** The booking pages of a member and of the teams they lead (BR-CAL-006, BR-CAL-009). */
@Injectable()
export class BookingPages {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly directory: MemberDirectory,
  ) {}

  async list(actor: ActorContext): Promise<BookingPageListResponse> {
    const { pages, teams, address } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const led = await ledTeamNames(tx, caller, "booking-pages.manage");
      const rows = await tx
        .select()
        .from(bookingPages)
        .where(
          and(
            eq(bookingPages.workspaceId, caller.workspaceId),
            or(eq(bookingPages.ownerMembershipId, caller.membershipId), led.length > 0 ? inArray(bookingPages.ownerTeamId, led.map(({ id }) => id)) : undefined),
          ),
        );
      const described: Described[] = [];
      for (const row of rows) described.push(await this.describe(tx, row));
      return { pages: described, teams: led, address: await this.address(tx, caller.workspaceId) };
    });
    const names = new Map(teams.map(({ id, name }) => [id, name]));
    const data = await this.views(actor, pages, names, address);
    const place = ({ teamId, ownerName }: BookingPage) => (teamId ? `1${ownerName.toLowerCase()}` : "0");
    return { data: data.sort((a, b) => place(a).localeCompare(place(b), "en")), teams };
  }

  /** Saves the whole page. Nothing changed is no new version. */
  async save(actor: ActorContext, input: SaveBookingPageInput): Promise<BookingPageResponse> {
    const { saved, names, address } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const { workspaceId } = caller;
      if (input.teamId) await this.assertLeads(tx, caller, input.teamId);
      // Saves of a workspace run one after another, so an address or an owner is never taken twice.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`calendar:booking-pages:${workspaceId}`}, 0))`);
      const mine = input.teamId ? eq(bookingPages.ownerTeamId, input.teamId) : eq(bookingPages.ownerMembershipId, caller.membershipId);
      const [current] = await tx.select().from(bookingPages).where(and(eq(bookingPages.workspaceId, workspaceId), mine)).for("update");
      if (!current && input.expectedVersion !== undefined) throw notFound();
      if (current && current.version !== input.expectedVersion) {
        throw apiError(409, "VERSION_CONFLICT", "This booking page changed since you loaded it. Reload and try again.", { currentVersion: String(current.version) });
      }
      const [taken] = await tx
        .select({ id: bookingPages.id })
        .from(bookingPages)
        .where(and(eq(bookingPages.workspaceId, workspaceId), eq(bookingPages.slug, input.slug), current ? ne(bookingPages.id, current.id) : undefined));
      if (taken) throw apiError(409, "ADDRESS_TAKEN", "Another booking page of this workspace has this address.", { slug: "Another page has this address." });

      const workspaceSlug = (await this.address(tx, workspaceId)) ?? (await this.makeAddress(tx, workspaceId));
      const actorOf = { type: "MEMBER", workspaceId, membershipId: caller.membershipId } as const;
      if (input.active) await bookingSource(tx, workspaceId, actorOf);
      const values = {
        slug: input.slug,
        publicHash: publicHash(workspaceSlug, input.slug),
        active: input.active,
        meetingTypes: storedTypes(input.meetingTypes, current?.meetingTypes ?? [], randomUUID),
      };
      const row = current ? await this.change(tx, current, values) : await this.insert(tx, { ...values, workspaceId, ...(input.teamId ? { ownerTeamId: input.teamId } : { ownerMembershipId: caller.membershipId }) });
      if (row.version !== current?.version) {
        await append(tx, actorOf, {
          action: saveAction(current?.active ?? null, row.active),
          entityType: "booking-page",
          entityId: row.id,
          changes: { slug: row.slug, active: row.active, meetingTypes: row.meetingTypes.map(({ name }) => name), ...(row.ownerTeamId ? { teamId: row.ownerTeamId } : {}) },
        });
      }
      return { saved: await this.describe(tx, row), names: await teamNames(tx, workspaceId, input.teamId ? [input.teamId] : []), address: workspaceSlug };
    });
    const [data] = await this.views(actor, [saved], names, address);
    if (!data) throw new Error("A page that was saved can be shown.");
    return { data };
  }

  private async caller(tx: Transaction, actor: ActorContext) {
    const caller = await resolveActor(tx, actor);
    if (caller.membershipId !== actor.membershipId) throw notFound();
    if (!can(caller, "booking-pages.manage")) throw forbidden();
    return caller;
  }

  private async assertLeads(tx: Transaction, caller: ActorContext, teamId: string) {
    if (!(await teamExists(tx, caller.workspaceId, teamId))) throw notFound();
    const led = await ledTeams(tx, caller, "booking-pages.manage");
    if (!led.all && !led.ids.has(teamId)) throw forbidden("Only an owner, an admin or the team's manager can change a team's booking page.");
  }

  private async address(tx: Transaction, workspaceId: string): Promise<string | null> {
    const [row] = await tx.select({ slug: bookingAddresses.slug }).from(bookingAddresses).where(eq(bookingAddresses.workspaceId, workspaceId));
    return row?.slug ?? null;
  }

  /** Other workspaces' addresses are invisible here; the unique key is what says that one is taken. */
  private async makeAddress(tx: Transaction, workspaceId: string): Promise<string> {
    const { name } = await workspaceSettings(tx, workspaceId);
    for (let attempt = 0; attempt < ADDRESS_ATTEMPTS; attempt += 1) {
      const slug = addressCandidate(name, attempt, random);
      const [made] = await tx.insert(bookingAddresses).values({ workspaceId, slug }).onConflictDoNothing().returning({ slug: bookingAddresses.slug });
      if (made) return made.slug;
    }
    throw new Error("No free address was found for the workspace.");
  }

  private async insert(tx: Transaction, values: typeof bookingPages.$inferInsert): Promise<BookingPageRow> {
    const [row] = await tx.insert(bookingPages).values(values).returning();
    if (!row) throw new Error("Insert returned no row.");
    return row;
  }

  private async change(tx: Transaction, current: BookingPageRow, values: Pick<BookingPageRow, "slug" | "publicHash" | "active" | "meetingTypes">): Promise<BookingPageRow> {
    const same = current.slug === values.slug && current.active === values.active && isDeepStrictEqual(current.meetingTypes, values.meetingTypes);
    if (same) return current;
    const [row] = await tx
      .update(bookingPages)
      .set({ ...values, version: current.version + 1, updatedAt: sql`statement_timestamp()` })
      .where(and(eq(bookingPages.workspaceId, current.workspaceId), eq(bookingPages.id, current.id)))
      .returning();
    if (!row) throw new Error("A locked page can be updated.");
    return row;
  }

  private async describe(tx: Transaction, row: BookingPageRow): Promise<Described> {
    return { row, hasHours: (await withHours(tx, row.workspaceId, await hostsOf(tx, row))).size > 0 };
  }

  private async views(actor: ActorContext, pages: readonly Described[], teams: ReadonlyMap<string, string>, address: string | null): Promise<BookingPage[]> {
    const members = await this.directory.namesOf(actor.workspaceId, pages.flatMap(({ row }) => row.ownerMembershipId ?? []));
    return pages.map(({ row, hasHours }) => ({
      id: row.id,
      teamId: row.ownerTeamId,
      ownerName: (row.ownerTeamId ? teams.get(row.ownerTeamId) : members.get(row.ownerMembershipId ?? "")) ?? "Unknown",
      slug: row.slug,
      url: `${webOrigin()}/book/${address}/${row.slug}`,
      active: row.active,
      hasHours,
      meetingTypes: row.meetingTypes,
      version: row.version,
      updatedAt: row.updatedAt.toISOString(),
    }));
  }
}
