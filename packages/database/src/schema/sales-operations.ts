import { sql } from "drizzle-orm";
import { boolean, check, index, integer, numeric, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { workspaces } from "./tenancy.js";

// Sales operations-owned tables (MOD-SOP). Row-level security and the role grants live in the migration.
const instant = (name: string) => timestamp(name, { withTimezone: true });

/** Trimmed, 1–max code points, no control characters. */
const lineBounds = (column: unknown, max: number) =>
  sql`char_length(${column}) between 1 and ${sql.raw(String(max))} and ${column} !~ '^[[:space:]]|[[:space:]]$' and ${column} !~ '[[:cntrl:]]'`;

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
    // Free text: line breaks allowed, other control characters not.
    check("products_description_bounds", sql`char_length(${t.description}) between 1 and 2000 and replace(${t.description}, chr(10), '') !~ '[[:cntrl:]]'`),
    check("products_price", sql`${t.unitPrice} >= 0 and ${t.unitPrice} < 10000000000000`),
  ],
);
