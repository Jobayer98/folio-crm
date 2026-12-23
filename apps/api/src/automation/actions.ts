import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { BY_ROUTING, fillNote, stepPermission, type FieldValue, type Person, type RuleEntity, type RuleStep } from "@folio/contracts/automation";
import { sql } from "drizzle-orm";
import { Companies, Contacts } from "../customers/public.js";
import { Activities, Tasks } from "../engagement/public.js";
import { Leads } from "../leads/public.js";
import { NotificationFanout } from "../notifications/public.js";
import { WorkRefused, type Transaction } from "../platform/public.js";
import { Deals } from "../sales/public.js";
import { workspaceSettings, type DelegatedPrincipal, type Permission } from "../tenancy/public.js";
import { entities, type RecordFacts } from "./entities.js";
import { RoutingPolicy } from "./routing-policy.js";

export const STEP_SUBJECT = "automation-step";

/** A step that cannot be done, with the code its run shows. */
export class StepRefused extends WorkRefused {
  constructor(readonly code: string) {
    super(code);
  }
}

export interface StepContext {
  principal: DelegatedPrincipal;
  /** The author of the version that runs. */
  authorMembershipId: string;
  entity: RuleEntity;
  recordId: string;
}
export interface StepResult {
  /** The step's ID in the run's history; a notification refers to it. */
  id: string;
  changed: boolean;
  /** The task, note or member the step was about, when it is not the record. */
  targetId?: string;
}

/** What a step comes down to for its record: who is meant, when it is due and what it says. */
export interface StepPlan {
  members: string[];
  dueAt: string | null;
  subject: string | null;
  text: string | null;
}

export const permissionFor = (step: RuleStep, entity: RuleEntity): Permission => stepPermission(step.action, entity);

/** What a rule may do (BR-AUT-005). Every step is its owner's own command, run as the rule in the step's unit of work. */
@Injectable()
export class RuleActions {
  constructor(
    @Inject(Leads) private readonly leads: Leads,
    @Inject(Contacts) private readonly contacts: Contacts,
    @Inject(Companies) private readonly companies: Companies,
    @Inject(Deals) private readonly deals: Deals,
    @Inject(Tasks) private readonly tasks: Tasks,
    @Inject(Activities) private readonly activities: Activities,
    @Inject(NotificationFanout) private readonly notifications: NotificationFanout,
    @Inject(RoutingPolicy) private readonly routing: RoutingPolicy,
  ) {}

  async perform(tx: Transaction, step: RuleStep, context: StepContext): Promise<StepResult> {
    const id = randomUUID();
    const record = await this.facts(tx, context);
    const target = { type: entities[context.entity].type, id: context.recordId };
    const plan = await this.plan(tx, step, context, { record });
    switch (step.action) {
      case "create-task": {
        const targetId = await this.tasks.createFor(tx, context.principal, {
          title: step.title,
          dueAt: plan.dueAt as string,
          ...(step.priority ? { priority: step.priority } : {}),
          target,
          assigneeMembershipId: plan.members[0] as string,
        });
        return { id, changed: true, targetId };
      }
      case "assign-owner": {
        if (context.entity !== "LEAD") throw new StepRefused("NOT_FOR_RECORD");
        const [owner] = plan.members;
        // Routing found nobody: the lead stays with whoever has it.
        if (!owner) return { id, changed: false };
        if (record.ownerMembershipId === owner) return { id, changed: false, targetId: owner };
        await this.leads.assign(context.principal, context.recordId, { expectedVersion: record.version, ownerMembershipId: owner });
        return { id, changed: true, targetId: owner };
      }
      case "add-tag":
        if (record.tagIds.includes(step.tagId)) return { id, changed: false };
        return { id, changed: await this.update(tx, context, record, { tagIds: [...record.tagIds, step.tagId] }) };
      case "remove-tag":
        if (!record.tagIds.includes(step.tagId)) return { id, changed: false };
        return { id, changed: await this.update(tx, context, record, { tagIds: record.tagIds.filter((tag) => tag !== step.tagId) }) };
      case "set-field":
        return { id, changed: await this.update(tx, context, record, fieldPatch(step.field, step.value)) };
      case "add-note": {
        const targetId = await this.activities.noteFor(tx, context.principal, context.authorMembershipId, {
          target,
          subject: plan.subject as string,
          ...(plan.text ? { description: plan.text } : {}),
        });
        return { id, changed: true, targetId };
      }
      case "notify": {
        await this.notifications.notify(
          tx,
          { workspaceId: context.principal.workspaceId, eventId: id, actorKind: "AUTOMATION", actorId: context.principal.id },
          { kind: "AUTOMATION_NOTICE", recipients: plan.members, subject: { type: STEP_SUBJECT, id } },
        );
        return { id, changed: true };
      }
    }
  }

  /**
   * The step's people, day and words, filled in from the record. Refuses a step for the owner of a record without one.
   * `preview`: only to show it; lead routing then keeps its turn for the step itself.
   */
  async plan(tx: Transaction, step: RuleStep, context: StepContext, { record: known, preview = false }: { record?: RecordFacts; preview?: boolean } = {}): Promise<StepPlan> {
    const record = known ?? (await this.facts(tx, context));
    const { workspaceId, label } = context.principal;
    const plan: StepPlan = { members: [], dueAt: null, subject: null, text: null };
    if (step.action === "create-task") return { ...plan, members: [person(step.assignee, record, context)], dueAt: await dueAt(tx, workspaceId, step.dueInDays) };
    if (step.action === "assign-owner") {
      const owner = step.membershipId === BY_ROUTING ? (await this.routing.choose(tx, { workspaceId, leadId: context.recordId }, preview)).ownerMembershipId : step.membershipId;
      return { ...plan, members: owner ? [owner] : [] };
    }
    if (step.action === "notify") return { ...plan, members: step.recipients.type === "members" ? step.recipients.members : [person(step.recipients, record, context)] };
    if (step.action !== "add-note") return plan;
    const values = { "record.name": record.name, "rule.name": label, date: await today(tx, workspaceId) };
    return {
      ...plan,
      // A record without a name can leave nothing of a subject that is only its merge field.
      subject: cut(fillNote(step.subject, values).trim(), 200) || label,
      text: step.text === undefined ? null : cut(fillNote(step.text, values), 5_000) || null,
    };
  }

  private async facts(tx: Transaction, { entity, principal, recordId }: StepContext): Promise<RecordFacts> {
    const facts = await entities[entity].facts(tx, principal, recordId);
    if (!facts) throw new StepRefused("RECORD_MISSING");
    return facts;
  }

  /** Changes the record from the version the step read; whether anything changed shows in its version. */
  private async update(tx: Transaction, context: StepContext, record: RecordFacts, patch: Patch): Promise<boolean> {
    const { principal, recordId, entity } = context;
    const input = { expectedVersion: record.version, ...patch };
    if (entity === "LEAD") await this.leads.update(principal, recordId, input);
    else if (entity === "CONTACT") await this.contacts.update(principal, recordId, input);
    else if (entity === "COMPANY") await this.companies.update(principal, recordId, input);
    else await this.deals.annotateFor(tx, principal, recordId, input);
    return (await this.facts(tx, context)).version !== record.version;
  }
}

type Patch = { tagIds?: string[]; customFields?: Record<string, FieldValue>; lifecycleStage?: string | null };

/** `custom.<key>` or the lifecycle stage; a rule sets nothing else of a record (BR-AUT-005). */
export function fieldPatch(field: string, value: FieldValue): Patch {
  if (field.startsWith("custom.")) return { customFields: { [field.slice("custom.".length)]: value } };
  if (field !== "lifecycleStage" || (value !== null && typeof value !== "string")) throw new StepRefused("INVALID_INPUT");
  return { lifecycleStage: value };
}

function person(who: Person, record: RecordFacts, context: StepContext): string {
  if (who.type === "member") return who.membershipId;
  if (who.type === "author") return context.authorMembershipId;
  if (!record.ownerMembershipId) throw new StepRefused("NO_OWNER");
  return record.ownerMembershipId;
}

const cut = (value: string, length: number) => Array.from(value).slice(0, length).join("");

/** The last minute of the day that many days from today, in the workspace's time zone. */
async function dueAt(tx: Transaction, workspaceId: string, days: number): Promise<string> {
  const { timezone } = await workspaceSettings(tx, workspaceId);
  const { rows } = await tx.execute<{ due: string }>(
    sql`select to_char(((((statement_timestamp() at time zone ${timezone}::text)::date + ${days}::int + 1)::timestamp - interval '1 minute') at time zone ${timezone}::text) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as due`,
  );
  return rows[0]?.due as string;
}

async function today(tx: Transaction, workspaceId: string): Promise<string> {
  const { timezone } = await workspaceSettings(tx, workspaceId);
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: timezone }).format(new Date());
}
