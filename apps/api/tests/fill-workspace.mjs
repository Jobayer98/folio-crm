import { randomUUID } from "node:crypto";

export const quote = (name) => `"${name}"`;

function sample({ type, kind, name, label }) {
  if (kind === "e") return label;
  if (type.startsWith("_")) return "{}";
  if (type === "uuid") return randomUUID();
  if (type === "bool") return false;
  if (type === "json" || type === "jsonb") return "{}";
  if (type === "bytea") return Buffer.from(randomUUID());
  if (type.startsWith("timestamp") || type === "date") return new Date();
  if (/^(int|float|numeric)/.test(type)) return 1;
  if (/^(text|varchar|bpchar|citext)$/.test(type)) return randomUUID();
  if (type === "inet") return "127.0.0.1";
  throw new Error(`No sample value for ${type} (${name}).`);
}

/**
 * Fills every table that has a workspace, read from the catalog, so a new table is covered without a change here. Every
 * foreign key is set, optional ones too, so a wrong deletion order fails. Needs a superuser of a disposable database:
 * it drops the CHECK constraints, because the rows need not make sense, only exist.
 */
export async function filler(superuser) {
  const query = async (text, params) => (await superuser.query(text, params)).rows;
  for (const { t, conname } of await query(
    "select conrelid::regclass::text as t, conname from pg_constraint where contype = 'c' and connamespace = 'public'::regnamespace and conrelid <> 0",
  )) {
    await superuser.query(`alter table ${t} drop constraint ${quote(conname)}`);
  }
  const columns = await query(`select c.relname as table, a.attname as name, t.typname as type, t.typtype as kind, a.attnotnull as required,
      (select min(enumlabel::text) from pg_enum e where e.enumtypid = t.oid) as label
    from pg_class c join pg_attribute a on a.attrelid = c.oid join pg_type t on t.oid = a.atttypid
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
      and a.attgenerated = '' and a.attidentity = '' order by a.attnum`);
  const keys = await query(`select ch.relname as table, pa.relname as parent,
      array(select a.attname::text from unnest(c.conkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n order by k.i) as from,
      array(select a.attname::text from unnest(c.confkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.n order by k.i) as to
    from pg_constraint c join pg_class ch on ch.oid = c.conrelid join pg_class pa on pa.oid = c.confrelid
    where c.contype = 'f' and c.connamespace = 'public'::regnamespace`);
  const of = (table) => columns.filter((column) => column.table === table);
  const tables = [...new Set(columns.filter(({ name }) => name === "workspace_id").map(({ table }) => table))].filter((name) => name !== "erasure_ledger");

  /** Foreign keys and the workspace's own rules are off for this one transaction only. */
  async function unchecked(work) {
    await superuser.query("begin");
    try {
      await superuser.query("set local session_replication_role = replica");
      await work();
      await superuser.query("commit");
    } catch (error) {
      await superuser.query("rollback");
      throw error;
    }
  }

  /** One row in every table, each pointing at the others. Rows the workspace has already are used, not repeated. */
  async function fill(workspaceId) {
    const rows = new Map([["workspaces", { row: { id: workspaceId }, exists: true }]]);
    for (const table of tables) {
      const [found] = await query(`select * from ${quote(table)} where workspace_id = $1 limit 1`, [workspaceId]);
      if (found) rows.set(table, { row: found, exists: true });
      else {
        const row = Object.fromEntries(of(table).filter(({ required }) => required).map((column) => [column.name, sample(column)]));
        rows.set(table, { row: { ...row, workspace_id: workspaceId }, exists: false, linked: new Map() });
      }
    }
    // A parent outside the workspace is any row there is, or a new one, which may need a parent of its own.
    const parentsOf = (names) => keys.filter(({ table }) => names.includes(table)).map(({ parent }) => parent);
    const waiting = parentsOf(tables);
    for (const parent of waiting) {
      if (rows.has(parent)) continue;
      const [found] = await query(`select * from ${quote(parent)} limit 1`);
      rows.set(parent, found
        ? { row: found, exists: true }
        : { row: Object.fromEntries(of(parent).filter(({ required }) => required).map((column) => [column.name, sample(column)])), exists: false, linked: new Map() });
      if (!found) waiting.push(...parentsOf([parent]));
    }
    // A key's value may itself come from another key, so this repeats until nothing changes.
    for (let changed = true, round = 0; changed; round += 1) {
      if (round > 20) throw new Error("The foreign keys do not settle.");
      changed = false;
      for (const key of keys) {
        if (key.table === key.parent) continue;
        const target = rows.get(key.table);
        const parent = rows.get(key.parent);
        if (!target || target.exists || !parent) continue;
        for (const [index, column] of key.from.entries()) {
          const value = parent.row[key.to[index]];
          if (value === undefined || value === null || target.row[column] === value) continue;
          // Of two keys that share a column, the first one that has a value decides.
          if ((target.linked.get(column) ?? key) !== key) continue;
          target.linked.set(column, key);
          target.row[column] = value;
          changed = true;
        }
      }
    }
    await unchecked(async () => {
      for (const [table, { row, exists }] of rows) {
        if (exists) continue;
        const names = Object.keys(row);
        await superuser.query(
          `insert into ${quote(table)} (${names.map(quote)}) values (${names.map((_, index) => `$${index + 1}`)})`,
          Object.values(row).map((value) => (value !== null && typeof value === "object" && !(value instanceof Date) && !Buffer.isBuffer(value) ? JSON.stringify(value) : value)),
        );
      }
    });
    // Where a table points at itself, a second row points at the first.
    for (const { table, from, to } of keys.filter((key) => key.table === key.parent && tables.includes(key.table))) {
      const [first, second] = await query(`select * from ${quote(table)} where workspace_id = $1 order by id`, [workspaceId]);
      if (!second) await multiply(table, workspaceId, 1);
      const [target, source] = second ? [first, second] : await query(`select * from ${quote(table)} where workspace_id = $1 order by id`, [workspaceId]);
      const index = from.findIndex((name) => name !== "workspace_id");
      await unchecked(() => superuser.query(`update ${quote(table)} set ${quote(from[index])} = $1 where workspace_id = $2 and id = $3`, [target[to[index]], workspaceId, source.id]));
    }
  }

  /** Adds `count` copies of the workspace's row; columns of unique indexes other than the workspace get new values. */
  async function multiply(table, workspaceId, count) {
    const unique = new Set((await query(
      "select a.attname::text as name from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = $1::regclass and i.indisunique",
      [table],
    )).map(({ name }) => name));
    const names = of(table);
    const values = names.map(({ name, type, required }) => {
      if (name === "workspace_id" || !unique.has(name)) return `r.${quote(name)}`;
      if (!required) return "null";
      if (/^(int|numeric)/.test(type)) return `(n + 1)::${type}`;
      return type === "uuid" ? "gen_random_uuid()" : `gen_random_uuid()::text::${type}`;
    });
    await unchecked(() => superuser.query(
      `insert into ${quote(table)} (${names.map(({ name }) => quote(name))}) select ${values}
        from (select * from ${quote(table)} where workspace_id = $1 limit 1) r, generate_series(1, $2::int) n`,
      [workspaceId, count],
    ));
  }

  /** How many rows the workspace has in each table; tables without any are left out. */
  async function rowsOf(workspaceId, connection = superuser) {
    const found = {};
    for (const table of tables) {
      const { rows } = await connection.query(`select count(*)::int as n from ${quote(table)} where workspace_id = $1`, [workspaceId]);
      if (rows[0].n > 0) found[table] = rows[0].n;
    }
    return found;
  }
  return { tables, fill, multiply, rowsOf };
}
