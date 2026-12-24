// Documentation checks: links and anchors, acceptance-criterion coverage and ownership, and traceability-matrix
// agreement with the module specifications. Exits non-zero when any check fails.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const root = resolve(process.argv[2] ?? ".");
const problems = [];
const fail = (check, message) => problems.push(`${check}: ${message}`);
const read = (path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const pad = (n) => String(n).padStart(3, "0");

// ---- Links and anchors -------------------------------------------------
const markdown = [];
(function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", "generated"].includes(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (path.endsWith(".md")) markdown.push(path);
  }
})(join(root, "docs"));
for (const file of ["README.md", "AGENTS.md", "CLAUDE.md"]) markdown.push(join(root, file));

const slug = (heading) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
const anchorCache = new Map();
function anchorsOf(file) {
  if (!anchorCache.has(file)) {
    const anchors = new Set();
    const seen = new Map();
    for (const line of read(file).split("\n")) {
      const match = line.match(/^#{1,6}\s+(.*)$/);
      if (!match) continue;
      const base = slug(match[1]);
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      anchors.add(count ? `${base}-${count}` : base);
    }
    anchorCache.set(file, anchors);
  }
  return anchorCache.get(file);
}
for (const file of markdown) {
  const text = read(file).replace(/```[\s\S]*?```/g, "");
  for (const [, href] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(https?:|mailto:)/.test(href)) continue;
    const [path, anchor] = href.split("#");
    const target = path ? resolve(dirname(file), decodeURIComponent(path)) : file;
    const where = `${relative(root, file)} → ${href}`;
    if (!existsSync(target)) fail("link", where);
    else if (anchor && target.endsWith(".md") && statSync(target).isFile() && !anchorsOf(target).has(anchor.toLowerCase()))
      fail("anchor", where);
  }
}

// ---- Criteria, requirements and tests ----------------------------------
const modulesDir = join(root, "docs/modules");
const codes = {
  identity: "IDN",
  tenancy: "TEN",
  audit: "AUD",
  platform: "PLT",
  customers: "CUS",
  leads: "LEA",
  sales: "SAL",
  engagement: "ENG",
  analytics: "ANL",
  integrations: "INT",
  acquisition: "ACQ",
  customization: "CFG",
  "data-transfer": "DAT",
  files: "FIL",
  notifications: "NTF",
  conversations: "COM",
  automation: "AUT",
  "sales-operations": "SOP",
  billing: "BIL",
  calendar: "CAL",
  marketing: "MKT",
  support: "SUP",
  assistant: "AIA",
  sites: "SIT",
  "operator-console": "OPS",
};
// "001–003, 008" (optionally prefixed) → full IDs
function expand(text, kind, defaultCode) {
  const ids = [];
  let code = defaultCode;
  const pattern = new RegExp(`(?:${kind}-([A-Z]{3})-)?(\\d{3})(?:\\s*[–-]\\s*(?:${kind}-[A-Z]{3}-)?(\\d{3}))?`, "g");
  for (const match of text.matchAll(pattern)) {
    if (match[1]) code = match[1];
    if (!code) continue;
    const last = Number(match[3] ?? match[2]);
    for (let n = Number(match[2]); n <= last; n++) ids.push(`${kind}-${code}-${pad(n)}`);
  }
  return ids;
}

const criteria = new Map(); // AC id → { reqs, tests }
const requirements = new Set();
const tests = new Set();
for (const [module, code] of Object.entries(codes)) {
  for (const name of ["specification.md", "acceptance-criteria.md"]) {
    const path = join(modulesDir, module, name);
    if (!existsSync(path)) continue;
    for (const line of read(path).split("\n")) {
      for (const [id] of line.matchAll(/REQ-[A-Z]{3}-\d{3}/g)) if (id.includes(code)) requirements.add(id);
      if (name === "specification.md") for (const [id] of line.matchAll(/TC-[A-Z]{3}-\d{3}/g)) tests.add(id);
      const row = line.match(/^\|\s*(AC-[A-Z]{3}-\d{3})\s*\|/);
      if (!row) continue;
      if (criteria.has(row[1])) fail("criteria", `${row[1]} defined twice`);
      const cells = line.split("|").map((cell) => cell.trim());
      const reqs = name === "acceptance-criteria.md" ? expand(cells[3], "REQ", code) : [];
      criteria.set(row[1], { reqs, tests: [...line.matchAll(/TC-[A-Z]{3}-\d{3}/g)].map(([id]) => id) });
    }
  }
}
for (const [id, { tests: cited }] of criteria) {
  if (!cited.length) fail("criteria", `${id} names no test case`);
  for (const test of cited) if (!tests.has(test)) fail("criteria", `${id} cites undefined ${test}`);
}

// ---- Chore ownership (prompt.md) ----------------------------------------
const owners = new Map();
for (const line of read(join(root, "docs/implementation-plan.md")).split("\n")) {
  const chore = line.match(/^\|\s*(M\d\d-C\d\d)\s*\|/);
  if (!chore) continue;
  const cell = line.split("|")[4].replace(/\(also[^)]*\)/g, "");
  for (const id of expand(cell, "AC")) {
    if (!criteria.has(id)) fail("ownership", `${chore[1]} owns undefined ${id}`);
    owners.set(id, [...(owners.get(id) ?? []), chore[1]]);
  }
}
for (const id of criteria.keys()) {
  if (id.startsWith("AC-IDN-")) continue; // built in M02, before chore ownership
  const list = owners.get(id) ?? [];
  if (list.length !== 1) fail("ownership", `${id} owned by ${list.length ? list.join(", ") : "no chore"}`);
}

// ---- Traceability matrix ------------------------------------------------
const matrixPath = join(root, "docs/planning/traceability-matrix.md");
const matrix = read(matrixPath);
const cited = new Set([...criteria.values()].flatMap((entry) => entry.tests));
for (const test of tests) {
  if (!cited.has(test) && !matrix.includes(test)) fail("matrix", `${test} is cited by no criterion and not assigned in the matrix`);
}
const listed = new Set();
for (const line of matrix.split("\n")) {
  const row = line.match(/^\| (REQ-[A-Z]{3}-\d{3}) \|/);
  if (!row) continue;
  listed.add(row[1]);
  const own = [...criteria].filter(([, entry]) => entry.reqs.includes(row[1]));
  if (!own.length) continue; // verified elsewhere or Identity; stated in the row
  const cells = line.split("|").map((cell) => cell.trim());
  const same = (a, b) => JSON.stringify([...new Set(a)].sort()) === JSON.stringify([...new Set(b)].sort());
  if (!same(expand(cells[4], "AC"), own.map(([id]) => id))) fail("matrix", `${row[1]} criteria differ from the specification`);
  if (!same(expand(cells[6], "TC"), own.flatMap(([, entry]) => entry.tests))) fail("matrix", `${row[1]} tests differ from the specification`);
}
for (const id of requirements) if (!listed.has(id)) fail("matrix", `${id} missing from the matrix`);

console.log(
  `Checked ${markdown.length} documents, ${requirements.size} requirements, ${criteria.size} criteria, ${tests.size} test cases.`,
);
if (problems.length) {
  for (const problem of problems) console.error(problem);
  console.error(`${problems.length} problem(s).`);
  process.exit(1);
}
console.log("No problems.");
