import type {
  AcceptQuoteInput,
  CreateQuoteInput,
  DeclineQuoteInput,
  ListDealQuotesQuery,
  QuoteLineInput,
  QuoteStatus,
  SetQuoteLinesInput,
  UpdateQuoteInput,
} from "@folio/contracts/sales-operations";
import { products, quoteLines, quotes } from "@folio/database/schema/sales-operations";
import { Inject, Injectable } from "@nestjs/common";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { summaries as customerSummaries } from "../customers/public.js";
import { Database, apiError, idempotent, notFound, type Transaction } from "../platform/public.js";
import { Deals, assertEditable, assertVisible, contactIdsOfDeal, summaries as dealSummaries } from "../sales/public.js";
import { MemberDirectory, resolveActor, type ActorContext } from "../tenancy/public.js";
import { workspaceDay } from "./calendar.js";
import { decodeCursor, encodeCursor, fingerprint } from "./cursor.js";
import { quoteStatusChanged } from "./events.js";
import { linesOf, type QuoteLineRow, type QuoteRow } from "./quote-document.js";
import { linkView, linksOf } from "./quote-links.js";
import { QuotePdfs } from "./quote-pdfs.js";
import { totals } from "./money.js";
import { takeNumber } from "./quote-numbers.js";
import type { Quote, QuoteSummary } from "./types.js";

type Row = QuoteRow;
type LineRow = QuoteLineRow;
type NewLine = typeof quoteLines.$inferInsert;

const DEFAULT_PAGE = 25;
/** How long a new quote holds unless its author says otherwise. */
export const DEFAULT_VALID_DAYS = 30;

const now = sql`statement_timestamp()`;
const refused = (field: string, message: string) => apiError(400, "INVALID_INPUT", "Check the details and try again.", { [field]: message });
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This quote changed since you loaded it. Reload and try again.");
const revisionExists = () => apiError(409, "REVISION_EXISTS", "A new version of this quote is already being written.");
const validPassed = () => refused("validUntil", "Choose today or a later day.");

/** A repeated quote version comes from two revisions at once: the later one hears about it. */
async function guardRevision<T>(write: PromiseLike<T>): Promise<T> {
  try {
    return await write;
  } catch (error) {
    const { code, constraint } = (error as { cause?: { code?: string; constraint?: string } }).cause ?? {};
    if (code === "23505" && (constraint === "quotes_one_draft" || constraint === "quotes_number_version")) throw revisionExists();
    throw error;
  }
}

/**
 * Quotes for deals (BR-SOP-002 to BR-SOP-006, BR-SOP-009). Whoever sees a deal sees its quotes, and whoever may edit it
 * may write them. Every command locks the deal first and then all versions of the quote in order, so commands on one
 * quote run one after another and never wait for each other in a circle.
 */
@Injectable()
export class Quotes {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(Deals) private readonly deals: Deals,
    @Inject(QuotePdfs) private readonly pdfs: QuotePdfs,
  ) {}

  /** The deal's quotes, newest first, without the versions that a later one replaced. */
  async list(actor: ActorContext, dealId: string, query: ListDealQuotesQuery) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const filter = fingerprint({ quotesOf: dealId });
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, filter, (value) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(value) && !Number.isNaN(Date.parse(value))) : undefined;
    const rows = await this.run(actor, async (tx) => {
      await assertVisible(tx, actor, [dealId]);
      return tx
        .select({ quote: quotes, position: sql<string>`to_char(${quotes.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` })
        .from(quotes)
        .where(
          and(
            eq(quotes.workspaceId, actor.workspaceId),
            eq(quotes.dealId, dealId),
            ne(quotes.status, "SUPERSEDED"),
            position ? sql`(${quotes.createdAt}, ${quotes.id}) < (${position.value}::timestamptz, ${position.id}::uuid)` : undefined,
          ),
        )
        .orderBy(desc(quotes.createdAt), desc(quotes.id))
        .limit(limit + 1);
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: page.map(({ quote }) => summary(quote)),
      nextCursor: rows.length > limit && last ? encodeCursor(actor.workspaceId, filter, { value: last.position, id: last.quote.id }) : null,
    };
  }

  async get(actor: ActorContext, quoteId: string): Promise<{ data: Quote }> {
    const found = await this.run(actor, async (tx) => {
      const [row] = await tx.select().from(quotes).where(and(eq(quotes.workspaceId, actor.workspaceId), eq(quotes.id, quoteId)));
      if (!row) throw notFound();
      await assertVisible(tx, actor, [row.dealId]);
      const [lines, versions, deal, customers, pdf, links] = [
        await linesOf(tx, row),
        await tx
          .select({ id: quotes.id, version: quotes.version, status: quotes.status, sentAt: quotes.sentAt })
          .from(quotes)
          .where(and(eq(quotes.workspaceId, row.workspaceId), eq(quotes.number, row.number)))
          .orderBy(asc(quotes.version)),
        (await dealSummaries(tx, actor, [row.dealId])).get(row.dealId),
        await customerSummaries(tx, actor, { contactIds: row.contactId ? [row.contactId] : [] }),
        await this.pdfs.view(tx, row),
        await linksOf(tx, row),
      ];
      return { row, lines, versions, deal, pdf, links, contact: row.contactId ? customers.contacts.get(row.contactId) : undefined };
    });
    const { row, deal, contact } = found;
    const people = await this.members.describeMembers(actor, [row.createdByMembershipId, ...(row.decidedByMembershipId ? [row.decidedByMembershipId] : []), ...found.links.map((link) => link.createdByMembershipId)]);
    const person = (id: string) => ({ membershipId: id, name: people.get(id)?.name ?? null });
    return {
      data: {
        ...summary(row),
        deal: { id: row.dealId, title: deal && !deal.restricted ? deal.title : "", archived: deal && !deal.restricted ? deal.archived : false },
        contact: contact ? { id: contact.id, name: contact.restricted ? null : contact.name, restricted: contact.restricted } : null,
        note: row.note,
        lines: found.lines.map((line) => ({
          id: line.id,
          productId: line.productId,
          sku: line.sku,
          name: line.name,
          description: line.description,
          unit: line.unit,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          discountPercent: line.discountPercent,
          lineTotal: line.lineTotal,
        })),
        decidedAt: row.decidedAt?.toISOString() ?? null,
        decidedBy: row.decidedByMembershipId ? person(row.decidedByMembershipId) : null,
        decisionNote: row.decisionNote,
        versions: found.versions.map((entry) => ({ ...entry, sentAt: entry.sentAt?.toISOString() ?? null })),
        pdf: found.pdf,
        links: found.links.map((link) => linkView(link, person(link.createdByMembershipId).name)),
        createdBy: person(row.createdByMembershipId),
        updatedAt: row.updatedAt.toISOString(),
        rowVersion: row.rowVersion,
      },
    };
  }

  /** A new draft with its number. Repeating the request with its key returns the same quote. */
  async create(actor: ActorContext, dealId: string, input: CreateQuoteInput, key: string) {
    const scope = { kind: "MEMBERSHIP", id: actor.membershipId, workspaceId: actor.workspaceId } as const;
    const result = await this.run(actor, (tx) =>
      idempotent(tx, { scope, operation: "createQuote", key, input: { dealId, ...input } }, async () => {
        const caller = await this.caller(tx, actor);
        await assertEditable(tx, caller, dealId);
        if (input.contactId) await assertDealContact(tx, caller, dealId, input.contactId);
        const day = await workspaceDay(tx, caller.workspaceId, DEFAULT_VALID_DAYS);
        const validUntil = input.validUntil ?? day.later;
        if (validUntil < day.today) throw validPassed();
        const [row] = await tx
          .insert(quotes)
          .values({
            workspaceId: caller.workspaceId,
            dealId,
            contactId: input.contactId ?? null,
            number: await takeNumber(tx, caller.workspaceId, day.today),
            validUntil,
            note: input.note ?? null,
            createdByMembershipId: caller.membershipId,
          })
          .returning();
        if (!row) throw new Error("A quote insert returns its row.");
        const subtotal = input.lines?.length ? await this.writeLines(tx, row, [], input.lines) : row.subtotal;
        if (subtotal !== row.subtotal) await tx.update(quotes).set({ subtotal }).where(only(row));
        await this.audit(tx, caller, "quote.created", row, { dealId, validUntil, contactId: row.contactId, lineCount: input.lines?.length ?? 0, subtotal });
        return { status: 201, body: { id: row.id } };
      }),
    );
    return this.get(actor, result.body.id);
  }

  /** The contact, the last day and the note of a draft. */
  async update(actor: ActorContext, quoteId: string, input: UpdateQuoteInput) {
    await this.run(actor, async (tx) => {
      const { caller, row } = await this.open(tx, actor, quoteId, input.expectedVersion, "DRAFT");
      const next: Partial<Pick<Row, "contactId" | "validUntil" | "note">> = {};
      if (input.contactId !== undefined && input.contactId !== row.contactId) {
        if (input.contactId) await assertDealContact(tx, caller, row.dealId, input.contactId);
        next.contactId = input.contactId;
      }
      if (input.validUntil !== undefined && input.validUntil !== row.validUntil) {
        if (input.validUntil < (await workspaceDay(tx, caller.workspaceId)).today) throw validPassed();
        next.validUntil = input.validUntil;
      }
      if (input.note !== undefined && input.note !== row.note) next.note = input.note;
      if (Object.keys(next).length === 0) return;
      await this.save(tx, row, next);
      await this.audit(tx, caller, "quote.updated", row, {
        ...("contactId" in next ? { contactId: { old: row.contactId, new: next.contactId } } : {}),
        ...("validUntil" in next ? { validUntil: { old: row.validUntil, new: next.validUntil } } : {}),
        ...("note" in next ? { note: { changed: true } } : {}),
      });
    });
    return this.get(actor, quoteId);
  }

  /** Replaces the lines of a draft with this list and adds them up. */
  async setLines(actor: ActorContext, quoteId: string, input: SetQuoteLinesInput) {
    await this.run(actor, async (tx) => {
      const { caller, row } = await this.open(tx, actor, quoteId, input.expectedVersion, "DRAFT");
      const current = await linesOf(tx, row);
      const subtotal = await this.writeLines(tx, row, current, input.lines);
      await this.save(tx, row, { subtotal });
      // Counts and the total only: the lines hold what the workspace wrote to a customer.
      await this.audit(tx, caller, "quote.line-changed", row, { lineCount: { old: current.length, new: input.lines.length }, subtotal: { old: row.subtotal, new: subtotal } });
    });
    return this.get(actor, quoteId);
  }

  /** From here on the version never changes, and its PDF is made. A version that was with the customer until now is replaced by it. */
  async send(actor: ActorContext, quoteId: string, expectedVersion: number) {
    await this.run(actor, async (tx) => {
      const { caller, row, versions, dealOwner } = await this.open(tx, actor, quoteId, expectedVersion, "DRAFT");
      if (versions.some((version) => version.status === "ACCEPTED")) {
        throw apiError(409, "QUOTE_ALREADY_ACCEPTED", "The customer has accepted an earlier version of this quote. Create a new quote instead.");
      }
      if (row.validUntil < (await workspaceDay(tx, caller.workspaceId)).today) throw validPassed();
      if ((await linesOf(tx, row)).length === 0) throw apiError(409, "QUOTE_EMPTY", "Add at least one line before you send this quote.");
      for (const earlier of versions.filter((version) => version.status === "SENT")) await this.become(tx, caller.membershipId, dealOwner, earlier, "SUPERSEDED");
      await this.become(tx, caller.membershipId, dealOwner, row, "SENT", { sentAt: now, ...this.pdfs.request(row) });
      await this.audit(tx, caller, "quote.sent", row, { subtotal: row.subtotal, validUntil: row.validUntil });
    });
    return this.get(actor, quoteId);
  }

  /** A draft with the same number and the next version, copied from a sent quote, which stays with the customer. */
  async revise(actor: ActorContext, quoteId: string, expectedVersion: number) {
    const id = await this.run(actor, async (tx) => {
      const { caller, row, versions } = await this.open(tx, actor, quoteId, expectedVersion, "SENT");
      if (versions.some((version) => version.status === "DRAFT")) throw revisionExists();
      const [copy] = await guardRevision(
        tx
          .insert(quotes)
          .values({
            workspaceId: row.workspaceId,
            dealId: row.dealId,
            contactId: row.contactId,
            number: row.number,
            version: row.version + 1,
            validUntil: row.validUntil,
            subtotal: row.subtotal,
            note: row.note,
            createdByMembershipId: caller.membershipId,
          })
          .returning(),
      );
      if (!copy) throw new Error("A quote insert returns its row.");
      const lines = (await linesOf(tx, row)).map(({ id: _id, ...line }) => ({ ...line, quoteId: copy.id }));
      if (lines.length) await tx.insert(quoteLines).values(lines);
      await this.audit(tx, caller, "quote.revised", copy, { lineCount: lines.length, subtotal: copy.subtotal });
      return copy.id;
    });
    return this.get(actor, id);
  }

  /** The customer said yes. With `updateDealAmount` the deal's amount becomes the total; its stage never changes. */
  async accept(actor: ActorContext, quoteId: string, input: AcceptQuoteInput) {
    await this.run(actor, async (tx) => {
      if (input.updateDealAmount) {
        // Before the quote is locked, as every command locks the deal first. The total of a sent quote is final, and
        // whether it may be accepted is checked under its lock; a refusal there takes this change back too.
        const caller = await this.caller(tx, actor);
        const [seen] = await tx.select().from(quotes).where(and(eq(quotes.workspaceId, actor.workspaceId), eq(quotes.id, quoteId)));
        if (!seen) throw notFound();
        await assertVisible(tx, caller, [seen.dealId]);
        if (seen.status === "SENT") await this.deals.setAmount(tx, caller, seen.dealId, seen.subtotal);
      }
      await this.answer(tx, actor, quoteId, input, "ACCEPTED", { dealAmountSet: input.updateDealAmount ?? false });
    });
    return this.get(actor, quoteId);
  }

  async decline(actor: ActorContext, quoteId: string, input: DeclineQuoteInput) {
    await this.run(actor, (tx) => this.answer(tx, actor, quoteId, input, "DECLINED", {}));
    return this.get(actor, quoteId);
  }

  private async answer(tx: Transaction, actor: ActorContext, quoteId: string, input: DeclineQuoteInput, to: "ACCEPTED" | "DECLINED", changes: Record<string, unknown>) {
    const { caller, row, dealOwner } = await this.open(tx, actor, quoteId, input.expectedVersion, "SENT");
    await this.become(tx, caller.membershipId, dealOwner, row, to, { decidedAt: now, decidedByMembershipId: caller.membershipId, decisionNote: input.note ?? null });
    await this.audit(tx, caller, to === "ACCEPTED" ? "quote.accepted" : "quote.declined", row, { subtotal: row.subtotal, ...changes });
  }

  /**
   * The quote for a command, locked with its other versions after the deal. Refuses, in this order: a quote the caller
   * cannot see (404) or edit (403), one in another state, and one that changed since `expectedVersion` (409).
   */
  private async open(tx: Transaction, actor: ActorContext, quoteId: string, expectedVersion: number, wanted: "DRAFT" | "SENT") {
    const caller = await this.caller(tx, actor);
    const [seen] = await tx
      .select({ dealId: quotes.dealId, number: quotes.number })
      .from(quotes)
      .where(and(eq(quotes.workspaceId, actor.workspaceId), eq(quotes.id, quoteId)));
    if (!seen) throw notFound();
    const { ownerMembershipId: dealOwner } = await assertEditable(tx, caller, seen.dealId);
    const versions = await tx
      .select()
      .from(quotes)
      .where(and(eq(quotes.workspaceId, actor.workspaceId), eq(quotes.number, seen.number)))
      .orderBy(asc(quotes.version))
      .for("update");
    const row = versions.find((version) => version.id === quoteId);
    if (!row) throw notFound();
    if (row.status !== wanted) {
      throw wanted === "DRAFT"
        ? apiError(409, "QUOTE_NOT_DRAFT", "This quote was sent and can no longer be changed. Revise it to make a new version.")
        : apiError(409, "QUOTE_NOT_SENT", "This can only be done while the quote is with the customer.");
    }
    // The clock ends a quote at midnight; the job that marks it follows within minutes.
    if (wanted === "SENT" && row.validUntil < (await workspaceDay(tx, caller.workspaceId)).today) {
      throw apiError(409, "QUOTE_EXPIRED", "This quote has expired. Create a new quote for the customer.");
    }
    if (row.rowVersion !== expectedVersion) throw versionConflict();
    return { caller, row, versions, dealOwner };
  }

  /** Re-reads the caller in this transaction, so a member demoted since the request began acts with current rights. */
  private async caller(tx: Transaction, actor: ActorContext) {
    const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
    if (caller.membershipId !== actor.membershipId) throw notFound();
    return caller;
  }

  private async become(tx: Transaction, by: string, dealOwner: string | null, row: Row, to: QuoteStatus, set: Parameters<Quotes["save"]>[2] = {}) {
    await this.save(tx, row, { ...set, status: to });
    await quoteStatusChanged(tx, { quoteId: row.id, dealId: row.dealId, dealOwnerMembershipId: dealOwner, from: row.status, to }, by);
  }

  private async save(tx: Transaction, row: Row, set: { [K in keyof Row]?: Row[K] | typeof now }) {
    await tx
      .update(quotes)
      .set({ ...set, rowVersion: row.rowVersion + 1, updatedAt: now })
      .where(only(row));
  }

  /** Writes the draft's lines in the order given and returns their sum. Kept lines keep their ID and what is left out. */
  private async writeLines(tx: Transaction, quote: Row, current: LineRow[], inputs: QuoteLineInput[]): Promise<string> {
    const kept = new Map(current.map((line) => [line.id, line]));
    const productIds = [...new Set(inputs.flatMap((input) => (input.productId ? [input.productId] : [])))];
    const catalog = new Map(
      productIds.length
        ? (await tx.select().from(products).where(and(eq(products.workspaceId, quote.workspaceId), inArray(products.id, productIds)))).map((product) => [product.id, product])
        : [],
    );
    const lines = inputs.map((input, index): NewLine & { discountPercent: string } => {
      const place = { workspaceId: quote.workspaceId, quoteId: quote.id, position: index + 1, lineTotal: "0" };
      if (input.id) {
        const line = kept.get(input.id);
        if (!line) throw refused("lines", "One of these lines is no longer on the quote. Reload and try again.");
        return { ...line, ...given(input), ...place };
      }
      if (input.productId) {
        const product = catalog.get(input.productId);
        if (!product || product.archivedAt || !product.active) throw apiError(400, "PRODUCT_UNAVAILABLE", "This product is not offered in new quotes. Choose another one.", { lines: "Choose a product that is offered." });
        const { sku, name, description, unit, unitPrice } = product;
        return { productId: product.id, sku, name, description, unit, unitPrice, quantity: "0", discountPercent: "0", ...given(input), ...place };
      }
      return { productId: null, sku: null, name: "", description: null, unit: null, unitPrice: "0", quantity: "0", discountPercent: "0", ...given(input), ...place };
    });
    const sums = totals(lines);
    if (!sums) throw refused("lines", "The total is too large. It must stay below 10,000,000,000,000.");
    if (current.length) await tx.delete(quoteLines).where(and(eq(quoteLines.workspaceId, quote.workspaceId), eq(quoteLines.quoteId, quote.id)));
    if (lines.length) await tx.insert(quoteLines).values(lines.map((line, index) => ({ ...line, lineTotal: sums.lineTotals[index] as string })));
    return sums.subtotal;
  }

  private run<T>(actor: ActorContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.database.run({ workspaceId: actor.workspaceId }, work);
  }

  private audit(tx: Transaction, caller: ActorContext, action: string, quote: Row, changes: Record<string, unknown>) {
    return append(
      tx,
      { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId },
      { action, entityType: "quote", entityId: quote.id, changes: { number: quote.number, version: quote.version, ...changes } },
    );
  }
}

/** The fields of a line that the caller sent. */
const given = ({ id: _id, productId: _productId, ...fields }: QuoteLineInput) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<Pick<LineRow, "name" | "description" | "unit" | "quantity" | "unitPrice" | "discountPercent">>;

const only = (row: Row) => and(eq(quotes.workspaceId, row.workspaceId), eq(quotes.id, row.id));

async function assertDealContact(tx: Transaction, caller: ActorContext, dealId: string, contactId: string) {
  if (!(await contactIdsOfDeal(tx, caller, dealId)).includes(contactId)) throw refused("contactId", "Choose a contact of the deal.");
}

const summary = (row: Row): QuoteSummary => ({
  id: row.id,
  number: row.number,
  version: row.version,
  status: row.status,
  validUntil: row.validUntil,
  subtotal: row.subtotal,
  sentAt: row.sentAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
});
