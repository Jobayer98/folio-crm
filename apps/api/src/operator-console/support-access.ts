import { randomUUID } from "node:crypto";
import type { OperatorAccessPage, OperatorAccessRequest as NewRequest } from "@folio/contracts/operator-console";
import { type AccessHours, type AccessScope, type AccessState, accessAnswerDays, accessHoursText, accessNever, accessNumber, accessScopeText, supportNumber } from "@folio/contracts/support";
import {
  operatorBusinessMembers as members, operatorBusinesses as businesses, operators, supportAccessRequests as requests, supportAccessViews as views, supportRequests as tickets,
} from "@folio/database/schema/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { type SQL, and, asc, desc, eq, gt, inArray, lte, ne, or, sql } from "drizzle-orm";
import { webOrigin } from "../auth/public.js";
import { OperatorDatabase, type SystemEmails, apiError, defineSystemEmail, notFound, outbox, textMatch, type MailMessage, type Transaction } from "../platform/public.js";
import { type AccessRefusal, type AccessStep, type ViewRefusal, endOf, refusalOf, stateAt, viewRefusal } from "./access-rules.js";
import { AccessScopes } from "./access-scopes.js";
import type { OperatorAccessRequest, OperatorAccessRequestSummary, OperatorAccessView } from "./access-types.js";
import type { Source } from "./http.js";
import { countRows, pageOf } from "./list.js";
import { OperatorLog, writeLog, type LogEntry } from "./log.js";
import type { OperatorContext } from "./sign-in.js";

/** One for each Owner, so that an email that fails is sent again to that Owner alone. */
export const accessRequested = { type: "operator-console.access-requested", version: 1 } as const;
export const accessDecided = { type: "operator-console.access-decided", version: 1 } as const;

export const accessRequestEmail = defineSystemEmail({
  key: "support-access-request", name: "Support access request", category: "SUPPORT", description: "To every Owner of a business, when Folio's support asks to look at its configuration.",
  variables: {
    "agent.name": { about: "Who asks.", sample: "Devon Ashby" },
    "workspace.name": { about: "The business.", sample: "Harbor & Pine" },
    "request.number": { about: "The request's number.", sample: "SA-1007" },
    "request.reason": { about: "Why access is needed, in the words of who asks.", sample: "The Meta sync stopped after your token expired. I need the sync log to find the first failed run.", required: true, lines: true },
    "request.scopes": { about: "What it would show.", sample: "Integration and sync logs, Job diagnostics", required: true },
    "request.duration": { about: "How long it would last.", sample: "4 hours", required: true },
    "request.deadline": { about: "The day on which the request lapses without an answer.", sample: "7 January 2027" },
    "action.url": { about: "The page where an Owner approves or denies.", sample: "", required: true },
  },
  subject: "Folio asks for access to {{workspace.name}} ({{request.number}})",
  body: `{{agent.name}} from Folio's support asks to look at {{workspace.name}}.

Why: {{request.reason}}

What: {{request.scopes}}. Only to read, and never ${accessNever}.

How long: {{request.duration}} from the moment you approve. You can end it earlier.

[Review the request]({{action.url}})

Nothing opens before an Owner approves it on that page. Without an answer the request ends on {{request.deadline}}. If you do not expect this, deny it there.`,
});

export const VIEWS_SHOWN = 50;
const numbered = /^(?:sa-?)?([0-9]{1,9})$/i;
const refusalText: Record<AccessRefusal, string> = {
  ACCESS_NOT_PENDING: "This request was already answered or withdrawn, or its time is over.",
  ACCESS_NOT_ACTIVE: "This access is not open. It may have ended meanwhile.",
};
const viewText: Record<ViewRefusal, string> = {
  ACCESS_NOT_YOURS: "Only the administrator who asked can open this.",
  ACCESS_NOT_OPEN: "This access is not open. It was not approved, or it has ended.",
  SCOPE_NOT_APPROVED: "The Owner did not approve this part.",
};

type Row = typeof requests.$inferSelect;
export const waiting = (now: Date) => and(eq(requests.state, "PENDING_APPROVAL"), gt(requests.expiresAt, now));
/** The state as `stateAt` reads it, for the database. */
const inState = (state: AccessState, now: Date): SQL | undefined => {
  if (state === "EXPIRED") return and(inArray(requests.state, ["PENDING_APPROVAL", "ACTIVE"]), lte(requests.expiresAt, now));
  return state === "PENDING_APPROVAL" || state === "ACTIVE" ? and(eq(requests.state, state), gt(requests.expiresAt, now)) : eq(requests.state, state);
};
function matching({ search, state, business }: OperatorAccessPage, now: Date): SQL | undefined {
  const number = search && numbered.exec(search)?.[1];
  return and(
    search ? or(textMatch(search, [sql`${businesses.name}`, sql`${requests.operatorName}`]).contains, number ? eq(requests.number, Number(number)) : undefined) : undefined,
    state ? or(...state.map((one) => inState(one, now))) : undefined,
    business ? eq(requests.workspaceId, business) : undefined,
  );
}
const orders = {
  number: sql`${requests.number}`,
  business: sql`lower(${businesses.name})`,
  requester: sql`lower(${requests.operatorName})`,
  ends: sql`coalesce(${requests.endedAt}, case when ${requests.state} = 'DENIED' then ${requests.decidedAt} end, ${requests.expiresAt})`,
};
const order = (sort: OperatorAccessPage["sort"]): SQL[] => {
  const by = orders[sort.replace("-", "") as keyof typeof orders];
  return [sort.startsWith("-") ? desc(by) : asc(by), desc(requests.number)];
};
const summary = (row: Row, businessName: string, now: Date): OperatorAccessRequestSummary => ({
  id: row.id, number: accessNumber(row.number), business: { id: row.workspaceId, name: businessName }, scopes: row.scopes, hours: row.hours, state: stateAt(row, now),
  requestedBy: row.operatorName, createdAt: row.createdAt.toISOString(), endsAt: endOf(row).toISOString(),
});

/** Access to a business that one of its Owners approves (BR-OPS-040): the console's side. It asks, looks and ends, and can never approve. */
@Injectable()
export class SupportAccessRequests {
  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(OperatorLog) private readonly log: OperatorLog,
    @Inject(AccessScopes) private readonly scopes: AccessScopes,
  ) {}

  async list(filter: OperatorAccessPage) {
    const { limit, offset } = pageOf(filter);
    const now = new Date();
    return this.console.run(async (tx) => {
      const where = matching(filter, now);
      const counted = await countRows(tx, sql`${requests} join ${businesses} on ${businesses.id} = ${requests.workspaceId}`, where);
      const rows = await tx
        .select({ request: requests, businessName: businesses.name })
        .from(requests)
        .innerJoin(businesses, eq(businesses.id, requests.workspaceId))
        .where(where)
        .orderBy(...order(filter.sort))
        .limit(limit)
        .offset(offset);
      return { data: rows.map(({ request, businessName }) => summary(request, businessName, now)), ...counted };
    });
  }

  /** How many wait for an Owner. */
  async waiting(): Promise<number> {
    return this.console.run((tx) => tx.$count(requests, waiting(new Date())));
  }

  get(id: string, reader: Pick<OperatorContext, "id">): Promise<{ data: OperatorAccessRequest }> {
    return this.console.run(async (tx) => {
      const [row] = await tx
        .select({ request: requests, businessName: businesses.name, ticketNumber: tickets.number })
        .from(requests)
        .innerJoin(businesses, eq(businesses.id, requests.workspaceId))
        .leftJoin(tickets, and(eq(tickets.workspaceId, requests.workspaceId), eq(tickets.id, requests.supportRequestId)))
        .where(eq(requests.id, id));
      if (!row) throw notFound();
      const { request, businessName, ticketNumber } = row;
      const seen = await tx.select({ scope: views.scope, viewedAt: views.viewedAt }).from(views).where(eq(views.requestId, id)).orderBy(desc(views.viewedAt), desc(views.id)).limit(VIEWS_SHOWN);
      const memberName = async (membershipId: string | null) => (membershipId ? ((await tx.select({ name: members.name }).from(members).where(eq(members.id, membershipId)))[0]?.name ?? null) : null);
      const [ender] = request.endedByOperatorId ? await tx.select({ name: operators.name }).from(operators).where(eq(operators.id, request.endedByOperatorId)) : [];
      return {
        data: {
          ...summary(request, businessName, new Date()),
          mine: request.operatorId === reader.id,
          reason: request.reason,
          ticket: request.supportRequestId && ticketNumber !== null ? { id: request.supportRequestId, number: supportNumber(ticketNumber) } : null,
          decidedBy: await memberName(request.decidedBy),
          decidedAt: request.decidedAt?.toISOString() ?? null,
          denialNote: request.denialNote,
          endedBy: ender?.name ?? (await memberName(request.endedByMembershipId)),
          endedAt: request.endedAt?.toISOString() ?? null,
          views: seen.map(({ scope, viewedAt }) => ({ scope, viewedAt: viewedAt.toISOString() })),
          viewCount: await tx.$count(views, eq(views.requestId, id)),
        },
      };
    });
  }

  /** Opens nothing. Every active Owner of the business gets an email that leads to where they decide. */
  async request({ businessId, scopes, hours, reason, ticketId }: NewRequest, actor: OperatorContext, source: Source) {
    const id = randomUUID();
    const business = await this.console.run((tx) => businessOf(tx, businessId));
    if (!business) throw notFound();
    const entry: LogEntry = { actor, source, action: "support-access.request", resource: { type: "support-access", id, label: business.name }, businessId, reason, details: { scopes, hours } };
    await this.log.attempt(entry, () =>
      this.console.run(async (tx) => {
        // A second click waits here and then finds the first request.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`support-access:${businessId}:${actor.id}`}, 0))`);
        if ((await businessOf(tx, businessId))?.status === "ERASING") throw businessGone();
        const [open] = await tx.select({ number: requests.number }).from(requests).where(and(eq(requests.workspaceId, businessId), eq(requests.operatorId, actor.id), waiting(new Date()))).limit(1);
        if (open) throw apiError(409, "ACCESS_ALREADY_REQUESTED", `Your request ${accessNumber(open.number)} for this business still waits for an answer.`);
        if (ticketId) {
          const [ticket] = await tx.select({ id: tickets.id }).from(tickets).where(and(eq(tickets.workspaceId, businessId), eq(tickets.id, ticketId)));
          if (!ticket) throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { ticketId: "Choose a ticket of this business." });
        }
        const [created] = await tx
          .insert(requests)
          .values({ id, workspaceId: businessId, supportRequestId: ticketId ?? null, operatorId: actor.id, operatorName: actor.name, scopes, hours, reason, expiresAt: sql`now() + make_interval(days => ${accessAnswerDays})` })
          .returning({ number: requests.number });
        if (!created) throw new Error("The request was not stored.");
        const owners = await tx.select({ membershipId: members.id }).from(members).where(and(eq(members.businessId, businessId), eq(members.role, "OWNER"), eq(members.status, "ACTIVE")));
        for (const { membershipId } of owners) await outbox.add(tx, { ...accessRequested, payload: { requestId: id, membershipId }, actorMembershipId: null });
        await writeLog(tx, "SUCCESS", { ...entry, resource: { type: "support-access", id, label: labelOf(created.number, business.name) } });
      }),
    );
    return this.get(id, actor);
  }

  withdraw(id: string, actor: OperatorContext, source: Source) {
    return this.close(id, "withdraw", actor, source);
  }
  end(id: string, actor: OperatorContext, source: Source) {
    return this.close(id, "end", actor, source);
  }

  /**
   * Reads one approved scope. The view is recorded and committed first, with its entry in the operator log, so nothing is
   * ever read that the Owner's list does not name. Every call checks again: the first one after the end is refused.
   */
  async view(id: string, scope: AccessScope, actor: OperatorContext, source: Source): Promise<{ data: OperatorAccessView }> {
    const { entry } = await this.entry(id, "support-access.view", actor, source);
    const facts = { ...entry, details: { scope } };
    const { businessId, viewedAt } = await this.log.attempt(facts, () =>
      this.console.run(async (tx) => {
        const request = await locked(tx, id);
        const refusal = viewRefusal(request, { operatorId: actor.id, scope }, new Date());
        if (refusal) throw apiError(403, refusal, viewText[refusal]);
        if ((await businessOf(tx, request.workspaceId))?.status === "ERASING") throw businessGone();
        const [view] = await tx.insert(views).values({ workspaceId: request.workspaceId, requestId: id, scope }).returning({ viewedAt: views.viewedAt });
        if (!view) throw new Error("The view was not stored.");
        await writeLog(tx, "SUCCESS", facts);
        return { businessId: request.workspaceId, viewedAt: view.viewedAt };
      }),
    );
    return { data: { scope, viewedAt: viewedAt.toISOString(), ...(await this.scopes.read(scope, businessId)) } };
  }

  /** Any administrator with the right may take back what one of them asked for: that only ever closes something. */
  private async close(id: string, step: Extract<AccessStep, "withdraw" | "end">, actor: OperatorContext, source: Source) {
    const { entry } = await this.entry(id, `support-access.${step}`, actor, source);
    await this.log.attempt(entry, () =>
      this.console.run(async (tx) => {
        const request = await locked(tx, id);
        assertStep(step, request, new Date());
        await tx.update(requests).set({ state: "REVOKED", endedAt: sql`now()`, endedByOperatorId: actor.id, version: sql`${requests.version} + 1` }).where(eq(requests.id, id));
        await writeLog(tx, "SUCCESS", { ...entry, before: { state: request.state }, after: { state: "REVOKED" } });
      }),
    );
    return this.get(id, actor);
  }

  private async entry(id: string, action: LogEntry["action"], actor: OperatorContext, source: Source): Promise<{ entry: LogEntry }> {
    const { data } = await this.get(id, actor);
    return { entry: { actor, source, action, resource: { type: "support-access", id, label: `${data.number} ${data.business.name}` }, businessId: data.business.id } };
  }
}

const labelOf = (number: number, name: string) => `${accessNumber(number)} ${name}`;
const businessGone = () => apiError(409, "BUSINESS_NOT_FOUND", "This business is gone or about to be erased.");
async function businessOf(tx: Transaction, id: string) {
  const [found] = await tx.select({ name: businesses.name, status: businesses.status }).from(businesses).where(eq(businesses.id, id));
  return found;
}
/** Both sides lock the row before they decide, so one of two steps at the same moment comes second and sees the first. */
async function locked(tx: Transaction, id: string): Promise<Row> {
  const [row] = await tx.select().from(requests).where(eq(requests.id, id)).for("update");
  if (!row) throw notFound();
  return row;
}
/** 409 for a step that does not fit the state the request is in now. */
export function assertStep(step: AccessStep, request: Parameters<typeof refusalOf>[1], now: Date): void {
  const refusal = refusalOf(step, request, now);
  if (refusal) throw apiError(409, refusal, refusalText[refusal]);
}

export const accessPage = (workspaceId: string) => `${webOrigin()}/w/${workspaceId}/settings/support-access`;
export function accessEmailValues(request: { workspaceId: string; number: number; operatorName: string; scopes: readonly AccessScope[]; hours: AccessHours; reason: string; expiresAt: Date }, workspaceName: string) {
  return {
    "agent.name": request.operatorName, "workspace.name": workspaceName, "request.number": accessNumber(request.number), "request.reason": request.reason,
    "request.scopes": request.scopes.map((scope) => accessScopeText[scope].name).join(", "), "request.duration": accessHoursText(request.hours),
    "request.deadline": new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", dateStyle: "long" }).format(request.expiresAt), "action.url": accessPage(request.workspaceId),
  };
}

/** The email to one Owner, as long as the request still waits and they are still an Owner. Its link opens the page and decides nothing. */
export async function accessRequestMail(tx: Transaction, emails: SystemEmails, { requestId, membershipId }: { requestId: string; membershipId: string }): Promise<MailMessage | null> {
  const [found] = await tx
    .select({ request: requests, workspaceName: businesses.name, to: members.email })
    .from(requests)
    .innerJoin(businesses, eq(businesses.id, requests.workspaceId))
    .innerJoin(members, eq(members.businessId, requests.workspaceId))
    .where(and(eq(requests.id, requestId), waiting(new Date()), eq(members.id, membershipId), eq(members.role, "OWNER"), eq(members.status, "ACTIVE"), ne(businesses.status, "ERASING")));
  if (!found) return null;
  return { to: found.to, ...(await emails.compose(tx, accessRequestEmail, accessEmailValues(found.request, found.workspaceName))) };
}
