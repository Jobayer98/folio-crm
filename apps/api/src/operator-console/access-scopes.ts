import type { AccessScope } from "@folio/contracts/support";
import { operatorBusinessConnections as connections, operatorBusinessMembers as members, operatorBusinesses as businesses, operatorInvoices as invoices } from "@folio/database/schema/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { asc, desc, eq, sql } from "drizzle-orm";
import { latestSyncRuns } from "../integrations/public.js";
import { Database, DeliveryLog, JobBoard, OperatorDatabase, notFound } from "../platform/public.js";
import { pipelineOutlines } from "../sales/public.js";
import { workspaceConfiguration } from "../tenancy/public.js";
import type { OperatorAccessBilling, OperatorAccessConfiguration, OperatorAccessIntegrations, OperatorAccessJobs, OperatorAccessView } from "./access-types.js";

const MEMBERS = 200;
const ROWS = 100;
const iso = (time: Date | null) => time?.toISOString() ?? null;

/**
 * What each scope shows of one business (BR-OPS-041). It names every field it reads, so that a new column stays out
 * until somebody adds it here, and it reads no table of leads, deals, contacts, companies, activities, files or
 * conversations. Whether the caller may see it is decided before: nothing here asks.
 */
@Injectable()
export class AccessScopes {
  private readonly readers: Record<AccessScope, (businessId: string) => Promise<Omit<OperatorAccessView, "scope" | "viewedAt">>> = {
    CONFIGURATION: async (id) => ({ configuration: await this.configuration(id) }),
    INTEGRATIONS: async (id) => ({ integrations: await this.integrations(id) }),
    JOBS: async (id) => ({ jobs: await this.jobs(id) }),
    BILLING: async (id) => ({ billing: await this.billing(id) }),
  };

  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(Database) private readonly database: Database,
    @Inject(DeliveryLog) private readonly deliveries: DeliveryLog,
    @Inject(JobBoard) private readonly board: JobBoard,
  ) {}

  read(scope: AccessScope, businessId: string) {
    return this.readers[scope](businessId);
  }

  private async configuration(id: string): Promise<OperatorAccessConfiguration> {
    // The owning modules read these in the business's own context: the console's role has no right to them.
    const { setUp, pipelines } = await this.database.run({ workspaceId: id }, async (tx) => ({ setUp: await workspaceConfiguration(tx, id), pipelines: await pipelineOutlines(tx, id) }));
    const people = await this.console.run((tx) =>
      tx
        .select({ name: members.name, email: members.email, role: members.role, status: members.status, joinedAt: members.joinedAt })
        .from(members)
        .where(eq(members.businessId, id))
        .orderBy(asc(members.status), sql`lower(${members.name})`, asc(members.id))
        .limit(MEMBERS + 1),
    );
    return { ...setUp, pipelines, members: people.slice(0, MEMBERS).map((person) => ({ ...person, joinedAt: person.joinedAt.toISOString() })), moreMembers: people.length > MEMBERS };
  }

  private async integrations(id: string): Promise<OperatorAccessIntegrations> {
    const runs = await this.database.run({ workspaceId: id }, (tx) => latestSyncRuns(tx, id, ROWS));
    return this.console.run(async (tx) => {
      const connected = await tx
        .select({
          provider: connections.provider, scope: connections.scope, status: connections.status, connectedBy: connections.connectedBy,
          lastSuccessAt: connections.lastSuccessAt, lastErrorAt: connections.lastErrorAt, lastErrorCode: connections.lastErrorCode,
        })
        .from(connections)
        .where(eq(connections.businessId, id))
        .orderBy(desc(connections.createdAt), asc(connections.id))
        .limit(ROWS);
      const { rows } = await this.deliveries.list(tx, { workspaceId: id }, { offset: 0, limit: ROWS, oldestFirst: false, countLimit: 1 });
      return {
        connections: connected.map((row) => ({ ...row, lastSuccessAt: iso(row.lastSuccessAt), lastErrorAt: iso(row.lastErrorAt) })),
        runs: runs.map((run) => ({ ...run, startedAt: iso(run.startedAt), finishedAt: iso(run.finishedAt) })),
        deliveries: rows.map(({ source, status, errorCode, attempts, receivedAt, processedAt }) => ({ source, status, errorCode, attempts, receivedAt: receivedAt.toISOString(), processedAt: iso(processedAt) })),
      };
    });
  }

  private async jobs(id: string): Promise<OperatorAccessJobs> {
    const { jobs, more } = await this.board.read();
    const own = jobs.filter(({ workspaceId }) => workspaceId === id).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return {
      jobs: own.slice(0, ROWS).map(({ queue, name, status, attempts, maxAttempts, errorCode, createdAt, finishedAt }) => ({ queue, name, status, attempts, maxAttempts, errorCode, createdAt: createdAt.toISOString(), finishedAt: iso(finishedAt) })),
      more: more || own.length > ROWS,
    };
  }

  private async billing(id: string): Promise<OperatorAccessBilling> {
    return this.console.run(async (tx) => {
      const [business] = await tx
        .select({ planName: businesses.planName, subscriptionState: businesses.subscriptionState, ownerName: businesses.ownerName, ownerEmail: businesses.ownerEmail })
        .from(businesses)
        .where(eq(businesses.id, id));
      if (!business) throw notFound();
      const { planName, subscriptionState, ownerName, ownerEmail } = business;
      const billed = await tx
        .select({ number: invoices.number, status: invoices.status, currency: invoices.currency, totalMinor: invoices.totalMinor, dueMinor: invoices.dueMinor, issuedAt: invoices.issuedAt })
        .from(invoices)
        .where(eq(invoices.businessId, id))
        .orderBy(desc(invoices.issuedAt), desc(invoices.id))
        .limit(ROWS);
      return { planName, subscriptionState, contact: ownerName && ownerEmail ? { name: ownerName, email: ownerEmail } : null, invoices: billed.map((invoice) => ({ ...invoice, issuedAt: invoice.issuedAt.toISOString() })) };
    });
  }
}
