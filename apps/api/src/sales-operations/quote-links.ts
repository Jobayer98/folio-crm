import { createHash, randomBytes } from "node:crypto";
import { quoteLinkExtraDays, quoteLinkLimit, type ListQuoteDocumentsQuery } from "@folio/contracts/sales-operations";
import { quoteShareLinks as links, quotes } from "@folio/database/schema/sales-operations";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, desc, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { webOrigin } from "../auth/public.js";
import { statusOf } from "../files/public.js";
import { Database, Participants, PublicTargets, apiError, notFound, type PublicTarget, type Transaction } from "../platform/public.js";
import { assertEditable, dealAccess, dealIdsFor, summaries as dealSummaries } from "../sales/public.js";
import { MemberDirectory, resolveActor, workspaceSettings, type ActorContext } from "../tenancy/public.js";
import { workspaceDay } from "./calendar.js";
import { customerQuote, type QuoteRow } from "./quote-document.js";
import { QuotePdfs } from "./quote-pdfs.js";
import type { CreatedQuoteLink, QuoteDocument, QuoteLink, SharedQuote } from "./types.js";

export const LINK_VIEW_ENDPOINT = "sales-operations.shared-quote";
export const LINK_PDF_ENDPOINT = "sales-operations.shared-quote-pdf";

type LinkRow = typeof links.$inferSelect;
const DOCUMENTS = 50;
/** Deals of one record that are looked through for documents. */
const DEALS = 200;
const now = sql`statement_timestamp()`;
const working = and(isNull(links.revokedAt), gt(links.expiresAt, now));
const forbidden = () => apiError(403, "FORBIDDEN", "You do not have permission to do this.");

/** Links that work now, latest first. The caller has checked that the reader sees the quote. */
export const linksOf = (tx: Transaction, quote: Pick<QuoteRow, "workspaceId" | "id">): Promise<LinkRow[]> =>
  tx.select().from(links).where(and(eq(links.workspaceId, quote.workspaceId), eq(links.quoteId, quote.id), working)).orderBy(desc(links.createdAt), desc(links.id));

export const linkView = (row: LinkRow, name: string | null): QuoteLink => ({
  id: row.id,
  createdAt: row.createdAt.toISOString(),
  createdBy: { membershipId: row.createdByMembershipId, name },
  expiresAt: row.expiresAt.toISOString(),
  viewCount: row.viewCount,
  lastViewedAt: row.lastViewedAt?.toISOString() ?? null,
});

/**
 * View-only links to quotes (BR-SOP-008): who may make and stop them, and what a visitor who has one gets. The token is
 * in the address only; the database keeps its hash.
 */
@Injectable()
export class QuoteLinks implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(QuotePdfs) private readonly pdfs: QuotePdfs,
  ) {}

  onModuleInit() {
    const lookup = async (tx: Transaction): Promise<PublicTarget | null> => {
      const { rows } = await tx.execute<{ link_id: string; workspace_id: string; active: boolean }>(sql`select link_id, workspace_id, active from quote_link_targets`);
      const row = rows[0];
      return row ? { id: row.link_id, workspaceId: row.workspace_id, active: row.active } : null;
    };
    for (const name of [LINK_VIEW_ENDPOINT, LINK_PDF_ENDPOINT]) this.participants.register(PublicTargets, { name, impl: { name, lookup, verify: () => true } });
  }

  async create(actor: ActorContext, quoteId: string, expiresOn?: string): Promise<CreatedQuoteLink> {
    const { workspaceId } = actor;
    const token = randomBytes(32).toString("base64url");
    const row = await this.database.run({ workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      await assertEditable(tx, caller, (await this.quote(tx, workspaceId, quoteId)).dealId);
      // Locked after the deal, as every command on a quote does; two links at once are then counted one by one.
      const quote = await this.quote(tx, workspaceId, quoteId, true);
      const { today } = await workspaceDay(tx, workspaceId);
      if (quote.status === "EXPIRED" || (quote.status === "SENT" && quote.validUntil < today)) {
        throw apiError(409, "QUOTE_EXPIRED", "This quote has expired. Create a new quote for the customer.");
      }
      if (quote.status === "DRAFT") throw apiError(409, "QUOTE_NOT_SHAREABLE", "Mark the quote as sent before you share it.");
      if (quote.status === "SUPERSEDED") throw apiError(409, "QUOTE_NOT_SHAREABLE", "A newer version replaced this quote. Share that one.");
      const { rows } = await tx.execute<{ last: string }>(sql`select to_char(${quote.validUntil}::date + ${quoteLinkExtraDays}::int, 'YYYY-MM-DD') as last`);
      const last = rows[0]?.last ?? quote.validUntil;
      if (last < today) throw apiError(409, "LINK_PERIOD_OVER", `A link works until ${quoteLinkExtraDays} days after the quote's last day, and those have passed.`);
      const until = expiresOn ?? last;
      if (until < today || until > last) {
        throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { expiresOn: until < today ? "Choose today or a later day." : `Choose ${last} or an earlier day.` });
      }
      if ((await tx.$count(links, and(eq(links.workspaceId, workspaceId), eq(links.quoteId, quoteId), working))) >= quoteLinkLimit) {
        throw apiError(409, "LINK_LIMIT", `A quote can have ${quoteLinkLimit} working links. Stop one you no longer need.`);
      }
      const { timezone } = await workspaceSettings(tx, workspaceId);
      const [created] = await tx
        .insert(links)
        .values({
          workspaceId,
          quoteId,
          tokenHash: createHash("sha256").update(token).digest(),
          // The end of that day where the workspace is.
          expiresAt: sql`(${until}::date + 1)::timestamp at time zone ${timezone}::text`,
          createdByMembershipId: caller.membershipId,
        })
        .returning();
      if (!created) throw new Error("A link insert returns its row.");
      await this.audit(tx, caller, "quote-link.created", quote, { linkId: created.id, expiresOn: until });
      return created;
    });
    const people = await this.members.describeMembers(actor, [row.createdByMembershipId]);
    return { link: linkView(row, people.get(row.createdByMembershipId)?.name ?? null), url: `${webOrigin()}/q/${token}` };
  }

  /** Works on an archived deal too: stopping a link is never too late. */
  async revoke(actor: ActorContext, quoteId: string, linkId: string): Promise<void> {
    const { workspaceId } = actor;
    await this.database.run({ workspaceId }, async (tx) => {
      const caller = await this.caller(tx, actor);
      const quote = await this.quote(tx, workspaceId, quoteId);
      if (!(await dealAccess(tx, caller, quote.dealId)).editable) throw forbidden();
      const link = and(eq(links.workspaceId, workspaceId), eq(links.quoteId, quoteId), eq(links.id, linkId));
      const [revoked] = await tx.update(links).set({ revokedAt: now }).where(and(link, isNull(links.revokedAt))).returning({ views: links.viewCount });
      if (revoked) await this.audit(tx, caller, "quote-link.revoked", quote, { linkId, views: revoked.views });
      else if ((await tx.$count(links, link)) === 0) throw notFound();
    });
  }

  /** The latest PDFs of quotes that are open or accepted, on the record's deals that the reader can see. */
  async documents(actor: ActorContext, { dealId, contactId, companyId }: ListQuoteDocumentsQuery): Promise<QuoteDocument[]> {
    const { workspaceId } = actor;
    return this.database.run({ workspaceId }, async (tx) => {
      const dealIds = dealId ? [dealId] : await dealIdsFor(tx, actor, { ...(contactId ? { contactId } : {}), ...(companyId ? { companyId } : {}) }, DEALS);
      const deals = await dealSummaries(tx, actor, dealIds);
      const visible = dealIds.filter((id) => deals.get(id)?.restricted === false);
      if (dealId && visible.length === 0) throw notFound();
      if (visible.length === 0) return [];
      const rows = await tx
        .select()
        .from(quotes)
        .where(and(eq(quotes.workspaceId, workspaceId), inArray(quotes.dealId, visible), inArray(quotes.status, ["SENT", "ACCEPTED"]), isNotNull(quotes.pdfFileId)))
        .orderBy(desc(quotes.sentAt), desc(quotes.id))
        .limit(DOCUMENTS);
      const files = await statusOf(tx, workspaceId, rows.flatMap((row) => row.pdfFileId ?? []));
      return rows.flatMap(({ id, number, version, dealId: ofDeal, pdfFileId }) => {
        const [file, deal] = [files.get(pdfFileId ?? ""), deals.get(ofDeal)];
        if (!pdfFileId || !file || deal?.restricted !== false) return [];
        return [{ quoteId: id, number, version, dealTitle: deal.title, fileId: pdfFileId, name: file.name, size: file.size }];
      });
    });
  }

  /** What the page of a link shows; counts the view. */
  show(target: PublicTarget): Promise<SharedQuote> {
    return this.shared(target, async (tx, quote) => {
      await tx.update(links).set({ viewCount: sql`${links.viewCount} + 1`, lastViewedAt: now }).where(and(eq(links.workspaceId, quote.workspaceId), eq(links.id, target.id)));
      const content = await customerQuote(tx, quote);
      const { today } = await workspaceDay(tx, quote.workspaceId);
      return {
        workspaceName: content.workspaceName,
        currency: content.currency,
        number: quote.number,
        version: quote.version,
        // The clock ends a quote at midnight; the job that marks it follows within minutes.
        status: quote.status === "SENT" && quote.validUntil < today ? "EXPIRED" : quote.status,
        sentOn: content.sentOn,
        validUntil: quote.validUntil,
        companyName: content.companyName,
        contactName: content.contactName,
        note: quote.note,
        lines: content.lines.map(({ name, sku, description, unit, quantity, unitPrice, discountPercent, lineTotal }) => ({ name, sku, description, unit, quantity, unitPrice, discountPercent, lineTotal })),
        subtotal: quote.subtotal,
        pdfReady: quote.pdfFileId !== null,
      };
    });
  }

  /** The PDF of a link's quote; 404 until it is there. */
  async download(target: PublicTarget) {
    const file = await this.pdfs.open(await this.shared(target, async (_tx, quote) => quote));
    if (!file) throw notFound();
    return file;
  }

  /** The link's quote, if the link still works: it may have been stopped since the request was let in. */
  private shared<T>({ id, workspaceId }: PublicTarget, work: (tx: Transaction, quote: QuoteRow) => Promise<T>): Promise<T> {
    if (!workspaceId) throw notFound();
    return this.database.run({ workspaceId }, async (tx) => {
      const [found] = await tx
        .select({ quote: quotes })
        .from(links)
        .innerJoin(quotes, and(eq(quotes.workspaceId, links.workspaceId), eq(quotes.id, links.quoteId)))
        .where(and(eq(links.workspaceId, workspaceId), eq(links.id, id), working));
      if (!found) throw notFound();
      return work(tx, found.quote);
    });
  }

  private async quote(tx: Transaction, workspaceId: string, id: string, lock = false): Promise<QuoteRow> {
    const query = tx.select().from(quotes).where(and(eq(quotes.workspaceId, workspaceId), eq(quotes.id, id)));
    const [row] = await (lock ? query.for("update") : query);
    if (!row) throw notFound();
    return row;
  }

  /** Re-reads the caller in this transaction, so a member demoted since the request began acts with current rights. */
  private async caller(tx: Transaction, actor: ActorContext) {
    const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
    if (caller.membershipId !== actor.membershipId) throw notFound();
    return caller;
  }

  private audit(tx: Transaction, { workspaceId, membershipId }: ActorContext, action: string, quote: QuoteRow, changes: Record<string, unknown>) {
    return append(tx, { type: "MEMBER", workspaceId, membershipId }, { action, entityType: "quote", entityId: quote.id, changes: { number: quote.number, version: quote.version, ...changes } });
  }
}
