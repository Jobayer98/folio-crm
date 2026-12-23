import { unitPricePattern, type CreateProductInput, type ListProductsQuery, type ProductSort, type UpdateProductInput } from "@folio/contracts/sales-operations";
import { products } from "@folio/database/schema/sales-operations";
import { Inject, Injectable } from "@nestjs/common";
import { and, asc, desc, eq, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Database, apiError, notFound, textMatch, type Transaction } from "../platform/public.js";
import { can, resolveActor, type ActorContext } from "../tenancy/public.js";
import { decodeCursor, encodeCursor, fingerprint } from "./cursor.js";
import type { Product } from "./types.js";

type Row = typeof products.$inferSelect;

const DEFAULT_PAGE = 25;
/** Fields whose old and new values may be audited. The description is free text: changed, never its value. */
const STRUCTURED = ["sku", "name", "unit", "unitPrice", "active"] as const;

const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This product changed since you loaded it. Reload and try again.");
const skuExists = () => {
  const message = "Another product, perhaps an archived one, already has this SKU.";
  return apiError(409, "SKU_EXISTS", message, { sku: message });
};

/** The unique index decides who gets a SKU, also between two requests at once: the loser hears 409. */
async function guardSku<T>(write: PromiseLike<T>): Promise<T> {
  try {
    return await write;
  } catch (error) {
    const { code, constraint } = (error as { cause?: { code?: string; constraint?: string } }).cause ?? {};
    if (code === "23505" && constraint === "products_sku") throw skuExists();
    throw error;
  }
}

const sortColumn: Record<ProductSort, SQL> = {
  name: sql`lower(${products.name})`,
  sku: sql`lower(${products.sku})`,
  unitPrice: sql`${products.unitPrice}`,
};

/** A price as the database stores and returns it, so equal prices compare equal: "6.4" is "6.40". */
const storedPrice = (price: string) => {
  const [whole, decimals = ""] = price.split(".");
  return `${whole}.${decimals.padEnd(2, "0")}`;
};

/**
 * The catalog of products and services (BR-SOP-001). Every statement runs in the workspace's unit of work, so RLS
 * confines it to that workspace. Every change writes its audit entry in the same transaction.
 */
@Injectable()
export class Products {
  constructor(@Inject(Database) private readonly database: Database) {}

  async list(actor: ActorContext, query: ListProductsQuery) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const sort = query.sort ?? "name";
    const direction = query.direction ?? "asc";
    const status = query.status ?? "active";
    const filter = fingerprint({ sort, direction, status, active: query.active, q: query.q });
    const position = query.cursor
      ? decodeCursor(query.cursor, actor.workspaceId, filter, (value) => (sort === "unitPrice" ? unitPricePattern.test(value) : value.length <= 1000))
      : undefined;
    const key = sortColumn[sort];
    const matching = and(
      eq(products.workspaceId, actor.workspaceId),
      status === "active" ? isNull(products.archivedAt) : status === "archived" ? isNotNull(products.archivedAt) : undefined,
      query.active === undefined ? undefined : eq(products.active, query.active === "true"),
      query.q ? textMatch(query.q, [sql`${products.name}`, sql`${products.sku}`]).contains : undefined,
    );
    const after = position
      ? sql`(${key}, ${products.id}) ${sql.raw(direction === "asc" ? ">" : "<")} (${sort === "unitPrice" ? sql`${position.value}::numeric` : position.value}, ${position.id}::uuid)`
      : undefined;
    const order = direction === "asc" ? asc : desc;
    const { rows, total } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const rows = await tx
        .select({ product: products, position: sql<string>`${key}::text` })
        .from(products)
        .where(and(matching, after))
        .orderBy(order(key), order(products.id))
        .limit(limit + 1)
        .offset(query.page ? (query.page - 1) * limit : 0);
      const [counted] = await tx.select({ total: sql<number>`count(*)::int` }).from(products).where(matching);
      return { rows, total: counted?.total ?? 0 };
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: page.map((row) => view(row.product)),
      nextCursor: rows.length > limit && last ? encodeCursor(actor.workspaceId, filter, { value: last.position, id: last.product.id }) : null,
      total,
    };
  }

  async get(actor: ActorContext, productId: string) {
    const [row] = await this.database.run({ workspaceId: actor.workspaceId }, (tx) =>
      tx.select().from(products).where(and(eq(products.workspaceId, actor.workspaceId), eq(products.id, productId))),
    );
    if (!row) throw notFound();
    return { data: view(row) };
  }

  async create(actor: ActorContext, input: CreateProductInput) {
    const row = await this.run(actor, async (tx) => {
      const caller = await this.manager(tx, actor);
      const [created] = await guardSku(
        tx
          .insert(products)
          .values({
            workspaceId: actor.workspaceId,
            sku: input.sku,
            name: input.name,
            description: input.description ?? null,
            unit: input.unit,
            unitPrice: input.unitPrice,
            active: input.active ?? true,
          })
          .returning(),
      );
      if (!created) throw new Error("Insert returned no row.");
      await this.audit(tx, caller, "product.created", created.id, {
        sku: created.sku,
        name: created.name,
        unit: created.unit,
        unitPrice: created.unitPrice,
        active: created.active,
        ...(created.description === null ? {} : { description: { changed: true } }),
      });
      return created;
    });
    return { data: view(row) };
  }

  /** Changes the fields that differ from the stored ones; without any, the product keeps its version. */
  async update(actor: ActorContext, productId: string, input: UpdateProductInput) {
    const row = await this.run(actor, async (tx) => {
      const caller = await this.manager(tx, actor);
      const current = await this.lock(tx, caller, productId, input.expectedVersion);
      const wanted = {
        sku: input.sku,
        name: input.name,
        description: input.description,
        unit: input.unit,
        unitPrice: input.unitPrice === undefined ? undefined : storedPrice(input.unitPrice),
        active: input.active,
      };
      const next = Object.fromEntries(
        Object.entries(wanted).filter(([field, value]) => value !== undefined && value !== current[field as keyof typeof wanted]),
      ) as Partial<Pick<Row, keyof typeof wanted>>;
      if (Object.keys(next).length === 0) return current;
      const updated = await this.save(tx, current, next);
      const changes: Record<string, unknown> = {};
      for (const field of STRUCTURED) if (field in next) changes[field] = { old: current[field], new: updated[field] };
      if ("description" in next) changes.description = { changed: true };
      await this.audit(tx, caller, "product.updated", productId, changes);
      return updated;
    });
    return { data: view(row) };
  }

  async archive(actor: ActorContext, productId: string, expectedVersion: number) {
    await this.run(actor, async (tx) => {
      const caller = await this.manager(tx, actor);
      const current = await this.lock(tx, caller, productId, expectedVersion);
      if (current.archivedAt) throw apiError(409, "ALREADY_ARCHIVED", "This product is already archived.");
      await this.save(tx, current, { archivedAt: sql`statement_timestamp()` });
      await this.audit(tx, caller, "product.archived", productId, { archived: { old: false, new: true } });
    });
  }

  async restore(actor: ActorContext, productId: string, expectedVersion: number) {
    const row = await this.run(actor, async (tx) => {
      const caller = await this.manager(tx, actor);
      const current = await this.lock(tx, caller, productId, expectedVersion);
      if (!current.archivedAt) throw apiError(409, "NOT_ARCHIVED", "This product is not archived.");
      const restored = await this.save(tx, current, { archivedAt: null });
      await this.audit(tx, caller, "product.restored", productId, { archived: { old: true, new: false } });
      return restored;
    });
    return { data: view(row) };
  }

  private run<T>(actor: ActorContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.database.run({ workspaceId: actor.workspaceId }, work);
  }

  /** Re-reads the caller in this transaction, so a member demoted since the request began acts with current rights. */
  private async manager(tx: Transaction, actor: ActorContext) {
    const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
    if (caller.membershipId !== actor.membershipId) throw notFound();
    if (!can(caller, "products.manage")) throw apiError(403, "FORBIDDEN", "You do not have permission to do this.");
    return caller;
  }

  /** The product, locked: 404 when the workspace has none with this ID, 409 when it changed since `expectedVersion`. */
  private async lock(tx: Transaction, caller: ActorContext, productId: string, expectedVersion: number): Promise<Row> {
    const [row] = await tx
      .select()
      .from(products)
      .where(and(eq(products.workspaceId, caller.workspaceId), eq(products.id, productId)))
      .for("update");
    if (!row) throw notFound();
    if (row.version !== expectedVersion) throw versionConflict();
    return row;
  }

  private async save(tx: Transaction, current: Row, changes: { [K in keyof Row]?: Row[K] | SQL }): Promise<Row> {
    const [saved] = await guardSku(
      tx
        .update(products)
        .set({ ...changes, version: current.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(and(eq(products.workspaceId, current.workspaceId), eq(products.id, current.id)))
        .returning(),
    );
    if (!saved) throw new Error("A locked product can be updated.");
    return saved;
  }

  private audit(tx: Transaction, caller: ActorContext, action: string, entityId: string, changes: Record<string, unknown>) {
    return append(tx, { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }, { action, entityType: "product", entityId, changes });
  }
}

const view = (row: Row): Product => ({
  id: row.id,
  sku: row.sku,
  name: row.name,
  description: row.description,
  unit: row.unit,
  unitPrice: row.unitPrice,
  active: row.active,
  archivedAt: row.archivedAt?.toISOString() ?? null,
  version: row.version,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});
