import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { createApp } from "../dist/app.js";
import { freePort } from "../tests/free-port.mjs";
import { client, startStack } from "../tests/stack.mjs";
import { percentile, seedLarge } from "./dataset.mjs";

// TC-CFG-008 AC-CFG-020 (spike S-A): lead lists filtered by custom fields on 100,000 leads with 20 custom fields in
// one workspace. Not part of `pnpm test`: it takes minutes and its numbers depend on the machine. After `pnpm build`:
//   node apps/api/benchmarks/custom-values.mjs
// It asks the standard lead filters and three custom-field conditions (equality on a pick list, a number range,
// containment on a multi-select) through the API as an Owner, a Manager and a Rep, and prints percentiles against the
// lead list budget (p95 under 300 ms). BENCH_ROUNDS sets how often each question is asked; BENCH_VALUES=0 stores no
// values, to measure the same questions without them.
const budget = 300;
const rounds = Number(process.env.BENCH_ROUNDS ?? 30);
const W = "/api/v1/workspaces/{workspaceId}";

const steps = [];
const stack = await startStack({ after: (step) => steps.push(step) }, "folio_bench_custom");
const { admin, cleanup } = stack;
let failed = false;

try {
  const started = Date.now();
  const { large, people } = await seedLarge(stack, { leads: 100_000, contacts: 1_000, companies: 500, deals: 1_000 });
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());

  // Twenty fields of the kinds a workspace adds: pick lists, numbers, money, dates, yes/no and text.
  const options = (prefix, n) => Array.from({ length: n }, (_, i) => ({ key: `${prefix}_${i + 1}`, label: `${prefix} ${i + 1}` }));
  const specs = [
    ...[1, 2, 3, 4].map((i) => ({ key: `pick_${i}`, type: "SELECT", options: options(`P${i}`, 8) })),
    ...[1, 2].map((i) => ({ key: `multi_${i}`, type: "MULTI_SELECT", options: options(`M${i}`, 6) })),
    ...[1, 2, 3, 4].map((i) => ({ key: `number_${i}`, type: "NUMBER", numberScale: 2 })),
    ...[1, 2].map((i) => ({ key: `money_${i}`, type: "MONEY" })),
    ...[1, 2].map((i) => ({ key: `date_${i}`, type: "DATE" })),
    ...[1, 2].map((i) => ({ key: `flag_${i}`, type: "BOOLEAN" })),
    ...[1, 2, 3, 4].map((i) => ({ key: `text_${i}`, type: "TEXT" })),
  ];
  const fields = [];
  for (const spec of specs) {
    const res = await call("POST", `${W}/custom-fields`, {
      path: `/api/v1/workspaces/${large.id}/custom-fields`,
      as: people.Owner,
      body: { entity: "LEAD", label: spec.key.replace("_", " "), required: false, ...spec },
      headers: { "Idempotency-Key": randomUUID() },
    });
    if (res.status !== 201) throw new Error(`field ${spec.key}: ${res.status} ${JSON.stringify(res.body)}`);
    fields.push({ ...spec, id: res.body.data.id });
  }
  // One value in five is empty, as on real records.
  const value = (field) => {
    const some = (expression) => `case when random() < 0.2 then null else ${expression} end`;
    switch (field.type) {
      case "SELECT":
        return some(`to_jsonb((array[${field.options.map((o) => `'${o.key}'`).join(",")}])[1 + floor(random() * ${field.options.length})::int + 0 * n])`);
      case "MULTI_SELECT":
        return some(`(select jsonb_agg(k) from unnest(array[${field.options.map((o) => `'${o.key}'`).join(",")}]) k where random() < 0.3 + 0 * n)`);
      case "NUMBER":
        return some("to_jsonb(round((random() * 10000)::numeric, 2)::text)");
      case "MONEY":
        return some("to_jsonb(round((random() * 50000)::numeric, 2)::text)");
      case "DATE":
        return some("to_jsonb((date '2024-01-01' + (floor(random() * 1000) + 0 * n)::int)::text)");
      case "BOOLEAN":
        return some("to_jsonb(random() < 0.5)");
      default:
        return some("to_jsonb('Value ' || floor(random() * 5000)::int + 0 * n)");
    }
  };
  await admin.query("set statement_timeout = 0");
  // BENCH_VALUES=0 keeps the fields but stores no values: the baseline that tells the values' own cost apart.
  if (process.env.BENCH_VALUES !== "0") await admin.query(
    `update leads l set custom_values = v.doc from (
       select id, jsonb_strip_nulls(jsonb_build_object(${fields.map((field) => `'${field.id}', ${value(field)}`).join(", ")})) doc
       from (select id, row_number() over () n from leads where workspace_id = $1) t
     ) v where l.id = v.id`,
    [large.id],
  );
  await admin.query("vacuum analyze leads");
  const { rows: [size] } = await admin.query("select count(*)::int leads, round(avg(octet_length(custom_values::text))) bytes from leads where workspace_id = $1", [large.id]);
  console.log(`Seeded in ${Math.round((Date.now() - started) / 1000)} s: ${size.leads} leads with ${fields.length} custom fields, ${size.bytes} bytes of values on average.`);

  const leaf = (field, operator, val) => ({ field, operator, value: val });
  const all = (...children) => ({ filter: { op: "and", children } });
  const year = new Date(Date.now() - 364 * 86_400_000).toISOString().slice(0, 10);
  const select = leaf("custom.pick_1", "eq", "P1_3");
  const range = leaf("custom.number_1", "gte", "2500");
  const rangeTop = leaf("custom.number_1", "lte", "5000");
  const contains = leaf("custom.multi_1", "in", ["M1_2"]);
  const questions = {
    "Standard: list leads, newest first": {},
    "Standard: status and created": all(leaf("status", "eq", "NEW"), leaf("createdAt", "gte", year)),
    "Standard: one owner": all(leaf("owner", "eq", large.memberships[2])),
    "Custom: pick list equality": all(select),
    "Custom: number range": all(range, rangeTop),
    "Custom: multi-select containment": all(contains),
    "Custom: all three together": all(select, range, rangeTop, contains),
    "Custom: three with status, by number": { ...all(leaf("status", "in", ["NEW", "CONTACTED"]), select, range, contains), sort: [{ field: "custom.number_1", direction: "desc" }] },
    "Custom: sort by money": { sort: [{ field: "custom.money_1", direction: "asc" }] },
  };
  const ask = async (body, as) => {
    const begun = performance.now();
    const res = await call("POST", `${W}/leads/query`, { path: `/api/v1/workspaces/${large.id}/leads/query`, as, body });
    const took = performance.now() - begun;
    if (res.status !== 200) throw new Error(`${res.status} ${JSON.stringify(res.body)}`);
    return { took, total: res.body.total };
  };
  const rows = [];
  for (const [name, body] of Object.entries(questions)) {
    for (const [role, as] of Object.entries(people)) {
      const times = [];
      let total = 0;
      for (let i = 0; i < rounds + 2; i += 1) {
        const answer = await ask(body, as);
        total = answer.total;
        if (i >= 2) times.push(answer.took);
      }
      times.sort((a, b) => a - b);
      const p95 = Math.round(percentile(times, 0.95));
      if (p95 >= budget) failed = true;
      rows.push({ question: name, role, matches: total, p50: Math.round(percentile(times, 0.5)), p95, max: Math.round(times.at(-1)), within: p95 < budget ? "yes" : "NO" });
    }
  }
  console.table(rows);
  console.log(failed ? `Spike S-A failed: a p95 reached ${budget} ms.` : `Spike S-A passed: every p95 under ${budget} ms.`);
} finally {
  for (const step of steps.reverse()) await step();
}
process.exitCode = failed ? 1 : 0;
