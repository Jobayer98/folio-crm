import { type ConsentChannel, type ConsentPersonType, type ConsentSource, type ConsentStatus, type SetConsentInput, consentChannels } from "@folio/contracts/communication";
import { channelConsentEvents as events, channelConsents as consents } from "@folio/database/schema/communication";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { append, type AuditActor } from "../audit/public.js";
import { contactAccess, lockSurvivor, survivorsOf } from "../customers/public.js";
import { LeadConversions, convertedContacts, leadAccess, lockLead } from "../leads/public.js";
import { Database, Participants, apiError, notFound, type Transaction } from "../platform/public.js";
import { MemberDirectory, can, reconfirmActor, type ActorContext } from "../tenancy/public.js";
import { consentStep, takesOver } from "./consent-rules.js";
import type { PersonConsent } from "./types.js";

export interface ConsentPerson {
  type: ConsentPersonType;
  id: string;
}
type Row = typeof consents.$inferSelect;

/** How many changes the record's page shows; the rest stay in the database. */
export const SHOWN_CHANGES = 50;

const forbidden = () => apiError(403, "FORBIDDEN", "You do not have permission to do this.");
const conflict = () => apiError(409, "VERSION_CONFLICT", "This consent changed since you loaded it. Check the latest state and try again.");
const recordArchived = () => apiError(409, "RECORD_ARCHIVED", "This record is archived. Restore it first.");
const leadConverted = () => apiError(409, "LEAD_CONVERTED", "This lead was converted. Record consent on its contact.");

const personOf = ({ type, id }: ConsentPerson) => (type === "CONTACT" ? { contactId: id } : { leadId: id });
const ofPerson = (table: typeof consents | typeof events, workspaceId: string, { type, id }: ConsentPerson) =>
  and(eq(table.workspaceId, workspaceId), eq(type === "CONTACT" ? table.contactId : table.leadId, id));

interface Change {
  workspaceId: string;
  person: ConsentPerson;
  channel: ConsentChannel;
  status: ConsentStatus;
  source: ConsentSource;
  changedByMembershipId: string | null;
  expectedVersion?: number | undefined;
  /** Apply only over a weaker state, judged on the locked row: a "no" given at the same moment stays. */
  onlyStricter?: boolean;
}

/** Keeps the new state and adds it to the history. The state before, or null when nothing changed. */
async function change(tx: Transaction, { expectedVersion, onlyStricter, person, ...to }: Change): Promise<ConsentStatus | null> {
  for (;;) {
    const [kept] = await tx
      .select({ id: consents.id, status: consents.status, version: consents.version })
      .from(consents)
      .where(and(ofPerson(consents, to.workspaceId, person), eq(consents.channel, to.channel)))
      .for("update");
    if (onlyStricter && !takesOver(to.status, kept?.status)) return null;
    const step = consentStep(kept ?? null, to.status, expectedVersion);
    if (step === "KEEP") return null;
    if (step === "CONFLICT") throw conflict();
    // Whole milliseconds, so the state and its entry in the history carry the same time.
    const row = { ...to, changedAt: sql`date_trunc('milliseconds', clock_timestamp())` };
    const [saved] = kept
      ? await tx.update(consents).set({ ...row, version: kept.version + 1 }).where(and(eq(consents.workspaceId, to.workspaceId), eq(consents.id, kept.id))).returning({ changedAt: consents.changedAt })
      : await tx.insert(consents).values({ ...row, ...personOf(person) }).onConflictDoNothing().returning({ changedAt: consents.changedAt });
    // Somebody recorded the first state at the same moment: decide again on theirs.
    if (!saved) continue;
    await tx.insert(events).values({ ...to, ...personOf(person), changedAt: saved.changedAt });
    return kept?.status ?? "UNKNOWN";
  }
}

async function changeAndAudit(tx: Transaction, actor: AuditActor, { workspaceId, ...to }: Change): Promise<void> {
  const before = await change(tx, { workspaceId, ...to });
  if (before === null) return;
  await append(tx, actor, {
    action: "consent.changed",
    entityType: to.person.type.toLowerCase(),
    entityId: to.person.id,
    changes: { channel: to.channel, status: { old: before, new: to.status }, source: to.source },
  });
}

/**
 * `consentOf`: the state of each of these contacts or leads on a channel, UNKNOWN where nobody recorded one. Like
 * `setConsent` it asks who the person is now, a converted lead's contact or a merged contact's survivor, so an
 * unsubscribe is seen whichever record is asked about. For the system: no visibility applies.
 */
export async function consentOf(tx: Transaction, workspaceId: string, type: ConsentPersonType, channel: ConsentChannel, ids: readonly string[]): Promise<Map<string, ConsentStatus>> {
  if (ids.length === 0) return new Map();
  const contactOf = type === "LEAD" ? await convertedContacts(tx, workspaceId, ids) : new Map(ids.map((id) => [id, id]));
  const survivorOf = await survivorsOf(tx, workspaceId, [...contactOf.values()]);
  const leadIds = ids.filter((id) => !contactOf.has(id));
  const rows = await tx
    .select({ contactId: consents.contactId, leadId: consents.leadId, status: consents.status })
    .from(consents)
    .where(and(eq(consents.workspaceId, workspaceId), eq(consents.channel, channel), or(inArray(consents.contactId, [...survivorOf.values()]), inArray(consents.leadId, leadIds))));
  const kept = new Map(rows.map((row) => [row.contactId ?? row.leadId, row.status]));
  return new Map(ids.map((id) => [id, kept.get(survivorOf.get(contactOf.get(id) ?? "") ?? id) ?? "UNKNOWN"]));
}

/**
 * `setConsent`: a change that no member made, such as an unsubscribe link, in the caller's unit of work; audited as the
 * system's. It goes to who the person is now: a converted lead's contact, or the contact a merged one went into. 404
 * for a missing person. Members use the API instead.
 */
export async function setConsent(
  tx: Transaction,
  { workspaceId, person, ...to }: { workspaceId: string; person: ConsentPerson; channel: ConsentChannel; status: ConsentStatus; source: Exclude<ConsentSource, "MEMBER" | "MERGE" | "CONVERSION"> },
): Promise<void> {
  await changeAndAudit(tx, { type: "SYSTEM", workspaceId }, { workspaceId, person: await personNow(tx, workspaceId, person), changedByMembershipId: null, ...to });
}

async function personNow(tx: Transaction, workspaceId: string, person: ConsentPerson): Promise<ConsentPerson> {
  let contactId: string | null = person.id;
  if (person.type === "LEAD") {
    const lead = await lockLead(tx, workspaceId, person.id);
    if (!lead) throw notFound();
    contactId = lead.contactId;
  }
  if (!contactId) return person;
  const id = await lockSurvivor(tx, workspaceId, contactId);
  if (!id) throw notFound();
  return { type: "CONTACT", id };
}

/** Whether contacts and leads agreed to messages, per channel, as members see and record it (BR-COM-022). */
@Injectable()
export class Consents implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  onModuleInit() {
    this.participants.register(LeadConversions, {
      name: "communication.consent",
      impl: { onConverted: (tx, conversion) => this.carryOver(tx, conversion) },
    });
  }

  async get(actor: ActorContext, person: ConsentPerson): Promise<{ data: PersonConsent }> {
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => this.load(tx, actor, person, await access(tx, actor, person)));
    return { data: await this.view(actor, loaded) };
  }

  async set(actor: ActorContext, person: ConsentPerson, { changes }: SetConsentInput): Promise<{ data: PersonConsent }> {
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await reconfirmActor(tx, actor);
      if (!can(caller, "consent.write")) throw forbidden();
      const state = await access(tx, caller, person, true);
      if (state.contactId) throw leadConverted();
      if (state.archived) throw recordArchived();
      // Always in the same order, so two members who change both channels do not wait for each other.
      for (const channel of consentChannels) {
        const wanted = changes.find((item) => item.channel === channel);
        if (!wanted) continue;
        await changeAndAudit(
          tx,
          { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId },
          { ...wanted, workspaceId: caller.workspaceId, person, source: "MEMBER", changedByMembershipId: caller.membershipId },
        );
      }
      return this.load(tx, caller, person, state);
    });
    return { data: await this.view(actor, loaded) };
  }

  /** What a lead answered goes on with its contact; on a contact that existed, the stricter of both. */
  private async carryOver(tx: Transaction, { workspaceId, leadId, contactId, membershipId }: { workspaceId: string; leadId: string; contactId: string; membershipId: string }) {
    const person = { type: "CONTACT", id: contactId } as const;
    const answered = await statesOf(tx, workspaceId, { type: "LEAD", id: leadId });
    if (answered.size === 0) return;
    for (const channel of consentChannels) {
      const status = answered.get(channel);
      if (!status) continue;
      await changeAndAudit(tx, { type: "MEMBER", workspaceId, membershipId }, { workspaceId, person, channel, status, source: "CONVERSION", changedByMembershipId: membershipId, onlyStricter: true });
    }
  }

  private async load(tx: Transaction, actor: ActorContext, person: ConsentPerson, { archived, contactId }: Access) {
    const rows = await tx.select().from(consents).where(ofPerson(consents, actor.workspaceId, person));
    const history = await tx
      .select()
      .from(events)
      .where(ofPerson(events, actor.workspaceId, person))
      .orderBy(desc(events.changedAt), desc(events.id))
      .limit(SHOWN_CHANGES + 1);
    return { rows, history, canChange: can(actor, "consent.write") && !archived && !contactId };
  }

  /** Names come from Identity, so they are read after the unit of work. */
  private async view(actor: ActorContext, { rows, history, canChange }: Awaited<ReturnType<Consents["load"]>>): Promise<PersonConsent> {
    const shown = history.slice(0, SHOWN_CHANGES);
    const names = await this.members.describeMembers(actor, [...rows, ...shown].flatMap((row) => row.changedByMembershipId ?? []));
    const described = ({ channel, status, source, changedByMembershipId: by, changedAt }: Omit<Row, "version">) => ({
      channel,
      status,
      source,
      changedBy: by ? { membershipId: by, name: names.get(by)?.name ?? "Unknown member" } : null,
      changedAt: changedAt.toISOString(),
    });
    return {
      channels: consentChannels.map((channel) => {
        const row = rows.find((kept) => kept.channel === channel);
        return row ? { ...described(row), version: row.version } : { channel, status: "UNKNOWN" as const, source: null, changedBy: null, changedAt: null, version: 0 };
      }),
      history: shown.map((row) => ({ id: row.id, ...described(row) })),
      hasOlder: history.length > SHOWN_CHANGES,
      canChange,
    };
  }
}

interface Access {
  archived: boolean;
  /** The contact a converted lead became. */
  contactId: string | null;
}

/** 404 when the member cannot see the contact or lead. Recording consent needs no right to edit the record itself. */
async function access(tx: Transaction, actor: ActorContext, { type, id }: ConsentPerson, lock = false): Promise<Access> {
  if (type === "LEAD") return leadAccess(tx, actor, id, lock);
  return { archived: (await contactAccess(tx, actor, id, lock)).archived, contactId: null };
}

async function statesOf(tx: Transaction, workspaceId: string, person: ConsentPerson) {
  const rows = await tx.select({ channel: consents.channel, status: consents.status }).from(consents).where(ofPerson(consents, workspaceId, person));
  return new Map(rows.map((row) => [row.channel, row.status]));
}
