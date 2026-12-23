import { Readable } from "node:stream";
import { quotes } from "@folio/database/schema/sales-operations";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, asc, eq, isNotNull, lte, sql } from "drizzle-orm";
import { FileIntake, FileParents, statusOf } from "../files/public.js";
import { Database, JobQueues, Jobs, Participants, failureCode, log, notFound, type Transaction } from "../platform/public.js";
import { assertVisible } from "../sales/public.js";
import { workspaceSettings, type ActorContext } from "../tenancy/public.js";
import { PdfRenderer } from "./pdf/renderer.js";
import { customerQuote, pdfDocument, pdfName, type QuoteRow } from "./quote-document.js";
import type { QuotePdf } from "./types.js";

const MAKE = "sales-operations.quote-pdf";
const SWEEP = 50;
/** The longest wait before another attempt, in minutes. */
const LONGEST_WAIT = 60;

interface Ref {
  workspaceId: string;
  id: string;
}
const only = ({ workspaceId, id }: Ref) => and(eq(quotes.workspaceId, workspaceId), eq(quotes.id, id));
const now = sql`statement_timestamp()`;

/**
 * The PDF of every version that was sent (BR-SOP-007), made by the worker and kept with Files. The quote's row says that
 * one is still to be made, so a lost job, a full storage or a crash only delays it. Once made it never changes.
 */
@Injectable()
export class QuotePdfs implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(JobQueues) private readonly queues: JobQueues,
    @Inject(FileIntake) private readonly intake: FileIntake,
    @Inject(PdfRenderer) private readonly renderer: PdfRenderer,
  ) {}

  onModuleInit() {
    this.participants.register(FileParents, { name: "sales-operations.quote", impl: { type: "QUOTE", access: (tx, actor, id) => this.access(tx, actor, id) } });
    this.jobs.handle({ name: MAKE, run: (data) => this.make(data as Ref) });
    this.jobs.every({ name: "sales-operations.quote-pdf-sweep", everySeconds: 60, run: () => this.sweep() });
  }

  /** Whoever sees the deal reads the PDF; nobody renames or deletes what the customer was sent. */
  private async access(tx: Transaction, actor: ActorContext, id: string) {
    const [quote] = await tx.select({ dealId: quotes.dealId }).from(quotes).where(only({ workspaceId: actor.workspaceId, id }));
    if (!quote) throw notFound();
    await assertVisible(tx, actor, [quote.dealId]);
    return { editable: false, archived: true };
  }

  /** What to set on a version that is being sent, in the caller's unit of work; its job is queued once that commits. */
  request({ workspaceId, id }: Ref) {
    this.database.afterCommit(() => this.queue({ workspaceId, id }));
    return { pdfDueAt: now };
  }

  async view(tx: Transaction, quote: QuoteRow): Promise<QuotePdf | null> {
    if (quote.status === "DRAFT") return null;
    const file = quote.pdfFileId ? (await statusOf(tx, quote.workspaceId, [quote.pdfFileId])).get(quote.pdfFileId) : undefined;
    if (file) return { status: "READY", fileId: quote.pdfFileId, name: file.name, size: file.size };
    return { status: !this.intake.keeps ? "UNAVAILABLE" : quote.pdfAttempts > 0 ? "DELAYED" : "PREPARING", fileId: null, name: null, size: null };
  }

  /** The PDF for whoever holds a link; null until it is there. */
  async open(quote: QuoteRow) {
    const file = quote.pdfFileId ? await this.intake.open(quote.workspaceId, quote.pdfFileId) : null;
    return file && { ...file, name: pdfName(quote) };
  }

  private async queue({ workspaceId, id }: Ref) {
    await this.queues.restore({ name: MAKE, jobId: `quote-pdf-${id}`, runAt: new Date(), data: { workspaceId, id } });
  }

  /** Every minute: versions whose job was lost or whose last attempt failed. */
  async sweep(): Promise<void> {
    if (!this.intake.keeps) return;
    const due = await this.database.run({ systemJob: "quote-pdf" }, (tx) =>
      tx.select({ workspaceId: quotes.workspaceId, id: quotes.id }).from(quotes).where(lte(quotes.pdfDueAt, now)).orderBy(asc(quotes.pdfDueAt)).limit(SWEEP),
    );
    for (const quote of due) await this.queue(quote);
  }

  /** Makes one PDF, unless it is there. A failure is put off, not thrown: the row says when to try again. */
  async make(ref: Ref): Promise<void> {
    const { workspaceId, id } = ref;
    const due = and(only(ref), isNotNull(quotes.pdfDueAt));
    if (!this.intake.keeps) return;
    try {
      const plan = await this.database.run({ workspaceId }, async (tx) => {
        const [quote] = await tx.select().from(quotes).where(due);
        // Nobody can open a workspace that waits for erasure. If the request is withdrawn, a later sweep goes on.
        if (!quote || (await workspaceSettings(tx, workspaceId)).status !== "ACTIVE") return null;
        return { name: pdfName(quote), document: pdfDocument(quote, await customerQuote(tx, quote)) };
      });
      if (!plan) return;
      const pdf = await this.renderer.render(plan.document);
      const stored = await this.intake.store({ workspaceId, parent: { type: "QUOTE", id }, name: plan.name, origin: "GENERATED", expectedBytes: pdf.length }, Readable.from([pdf]));
      let kept = false;
      try {
        kept = await this.database.run({ workspaceId }, async (tx) => {
          const [quote] = await tx.select({ id: quotes.id }).from(quotes).where(due).for("update");
          if (!quote) return false;
          const file = await this.intake.register(tx, stored, { type: "SYSTEM", workspaceId });
          await tx.update(quotes).set({ pdfFileId: file.id, pdfDueAt: null }).where(only(ref));
          return true;
        });
      } finally {
        if (!kept) await this.intake.discard(stored);
      }
    } catch (error) {
      log.warn("A quote's PDF was not made. It is tried again.", { workspaceId, errorCode: failureCode(error) });
      await this.database.run({ workspaceId }, (tx) =>
        tx
          .update(quotes)
          .set({
            pdfAttempts: sql`${quotes.pdfAttempts} + 1`,
            pdfDueAt: sql`statement_timestamp() + make_interval(mins => least(${LONGEST_WAIT}::int, power(2, least(${quotes.pdfAttempts}, 10))::int))`,
          })
          .where(due),
      );
    }
  }
}
