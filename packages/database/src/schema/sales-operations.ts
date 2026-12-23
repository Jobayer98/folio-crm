import { sql } from "drizzle-orm";
import { boolean, check, date, foreignKey, index, integer, numeric, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { contacts } from "./customers.js";
import { deals } from "./sales.js";
import { workspaceMemberships, workspaces } from "./tenancy.js";

// Sales operations-owned tables (MOD-SOP). Row-level security and the role grants live in the migration.
const instant = (name: string) => timestamp(name, { withTimezone: true });

/** Trimmed, 1–max code points, no control characters. */
const lineBounds = (column: unknown, max: number) =>
  sql`char_length(${column}) between 1 and ${sql.raw(String(max))} and ${column} !~ '^[[:space:]]|[[:space:]]$' and ${column} !~ '[[:cntrl:]]'`;

/** Free text of 1–max code points: line breaks allowed, other control characters not. */
const textBounds = (column: unknown, max: number) =>
  sql`char_length(${column}) between 1 and ${sql.raw(String(max))} and replace(${column}, chr(10), '') !~ '[[:cntrl:]]'`;
const money = (column: unknown) => sql`${column} >= 0 and ${column} < 10000000000000`;

/** What the workspace sells (BR-SOP-001). Prices are in the workspace currency; products are archived, never deleted. */
export const products = pgTable(
  "products",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    sku: text("sku").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    unit: text("unit").notNull(),
    unitPrice: numeric("unit_price", { precision: 15, scale: 2 }).notNull(),
    /** Offered in new quotes. */
    active: boolean("active").notNull().default(true),
    archivedAt: instant("archived_at"),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    unique("products_tenant_key").on(t.workspaceId, t.id),
    // Archived products keep their SKU, so an old quote's SKU never comes to mean something else.
    uniqueIndex("products_sku").on(t.workspaceId, sql`lower(${t.sku})`),
    index("products_name").on(t.workspaceId, sql`lower(${t.name})`, t.id),
    check("products_sku_shape", sql`${t.sku} ~ '^[A-Za-z0-9._-]{1,40}$'`),
    check("products_name_bounds", lineBounds(t.name, 200)),
    check("products_unit_bounds", lineBounds(t.unit, 20)),
    check("products_description_bounds", textBounds(t.description, 2000)),
    check("products_price", money(t.unitPrice)),
  ],
);

export const quoteStatuses = ["DRAFT", "SENT", "ACCEPTED", "DECLINED", "EXPIRED", "SUPERSEDED"] as const;
export type QuoteStatus = (typeof quoteStatuses)[number];

/**
 * One version of a quote for a deal (BR-SOP-003 to BR-SOP-006). Versions share their number. A trigger refuses any
 * change to what a sent version says, and any step between states that BR-SOP-004 does not have.
 */
export const quotes = pgTable(
  "quotes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    dealId: uuid("deal_id").notNull(),
    contactId: uuid("contact_id"),
    number: text("number").notNull(),
    version: integer("version").notNull().default(1),
    status: text("status").$type<QuoteStatus>().notNull().default("DRAFT"),
    /** The last day it holds, in the workspace's time zone. */
    validUntil: date("valid_until", { mode: "string" }).notNull(),
    subtotal: numeric("subtotal", { precision: 15, scale: 2 }).notNull().default("0"),
    note: text("note"),
    sentAt: instant("sent_at"),
    decidedAt: instant("decided_at"),
    decidedByMembershipId: uuid("decided_by_membership_id"),
    decisionNote: text("decision_note"),
    createdByMembershipId: uuid("created_by_membership_id").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    /** Guards against saving over someone else's change; `version` is the customer's. */
    rowVersion: integer("row_version").notNull().default(1),
  },
  (t) => [
    unique("quotes_tenant_key").on(t.workspaceId, t.id),
    unique("quotes_number_version").on(t.workspaceId, t.number, t.version),
    // A number has at most one version being written and one with the customer.
    uniqueIndex("quotes_one_draft").on(t.workspaceId, t.number).where(sql`${t.status} = 'DRAFT'`),
    uniqueIndex("quotes_one_sent").on(t.workspaceId, t.number).where(sql`${t.status} = 'SENT'`),
    index("quotes_deal").on(t.workspaceId, t.dealId, t.createdAt.desc(), t.id.desc()),
    index("quotes_contact").on(t.workspaceId, t.contactId).where(sql`${t.contactId} is not null`),
    index("quotes_expiry").on(t.validUntil, t.workspaceId).where(sql`${t.status} = 'SENT'`),
    foreignKey({ name: "quotes_deal_fk", columns: [t.workspaceId, t.dealId], foreignColumns: [deals.workspaceId, deals.id] }).onDelete("restrict"),
    foreignKey({ name: "quotes_contact_fk", columns: [t.workspaceId, t.contactId], foreignColumns: [contacts.workspaceId, contacts.id] }).onDelete("restrict"),
    foreignKey({
      name: "quotes_decider_fk",
      columns: [t.workspaceId, t.decidedByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "quotes_creator_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("quotes_status", sql`${t.status} in ('DRAFT', 'SENT', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'SUPERSEDED')`),
    check("quotes_versions", sql`${t.version} >= 1 and ${t.rowVersion} >= 1`),
    check("quotes_subtotal", money(t.subtotal)),
    check("quotes_note_bounds", textBounds(t.note, 500)),
    check("quotes_decision_note_bounds", textBounds(t.decisionNote, 500)),
    check("quotes_sent", sql`(${t.status} = 'DRAFT') = (${t.sentAt} is null)`),
    // Expiry is decided by the calendar, an answer by a member.
    check("quotes_decided", sql`(${t.status} in ('ACCEPTED', 'DECLINED', 'EXPIRED')) = (${t.decidedAt} is not null) and (${t.status} in ('ACCEPTED', 'DECLINED')) = (${t.decidedByMembershipId} is not null)`),
    check("quotes_decision_note", sql`${t.decisionNote} is null or ${t.status} in ('ACCEPTED', 'DECLINED')`),
  ],
);

/** A line of a quote (BR-SOP-003): what it says is its own copy, whatever happens to the product later. */
export const quoteLines = pgTable(
  "quote_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    quoteId: uuid("quote_id").notNull(),
    position: integer("position").notNull(),
    /** Where a catalog line was copied from; null for a typed line. */
    productId: uuid("product_id"),
    sku: text("sku"),
    name: text("name").notNull(),
    description: text("description"),
    unit: text("unit"),
    quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
    unitPrice: numeric("unit_price", { precision: 15, scale: 2 }).notNull(),
    discountPercent: numeric("discount_percent", { precision: 5, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 15, scale: 2 }).notNull(),
  },
  (t) => [
    unique("quote_lines_position").on(t.workspaceId, t.quoteId, t.position),
    index("quote_lines_product").on(t.workspaceId, t.productId).where(sql`${t.productId} is not null`),
    foreignKey({ name: "quote_lines_quote_fk", columns: [t.workspaceId, t.quoteId], foreignColumns: [quotes.workspaceId, quotes.id] }).onDelete("restrict"),
    foreignKey({ name: "quote_lines_product_fk", columns: [t.workspaceId, t.productId], foreignColumns: [products.workspaceId, products.id] }).onDelete("restrict"),
    check("quote_lines_position_bounds", sql`${t.position} between 1 and 200`),
    check("quote_lines_product", sql`(${t.productId} is null) = (${t.sku} is null)`),
    check("quote_lines_name_bounds", lineBounds(t.name, 200)),
    check("quote_lines_unit_bounds", lineBounds(t.unit, 20)),
    check("quote_lines_description_bounds", textBounds(t.description, 2000)),
    check("quote_lines_quantity", sql`${t.quantity} > 0 and ${t.quantity} < 1000000000`),
    check("quote_lines_price", money(t.unitPrice)),
    check("quote_lines_discount", sql`${t.discountPercent} between 0 and 100`),
    check("quote_lines_total", money(t.lineTotal)),
  ],
);

/** The next quote number of a workspace and year, and the prefix it gets (BR-SOP-006). */
export const quoteNumberSequences = pgTable(
  "quote_number_sequences",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    year: integer("year").notNull(),
    nextValue: integer("next_value").notNull().default(1),
    prefix: text("prefix").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.year] }),
    check("quote_number_sequences_next", sql`${t.nextValue} >= 1`),
    check("quote_number_sequences_prefix", sql`${t.prefix} ~ '^[A-Za-z0-9./_-]{1,10}$'`),
  ],
);
