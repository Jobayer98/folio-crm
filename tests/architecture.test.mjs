import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const repo = fileURLToPath(new URL("../", import.meta.url));
const source = /\.[cm]?[jt]sx?$/;
const skip = new Set(["node_modules", "dist", ".next", ".turbo", "tests", "coverage"]);
function* sources(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory() && !skip.has(entry.name)) yield* sources(file);
    else if (entry.isFile() && source.test(entry.name) && entry.name !== "next-env.d.ts") yield file;
  }
}

function dependencies(file) {
  const ast = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
  const imports = [];
  function visit(node) {
    let argument;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) argument = node.moduleSpecifier;
    if (ts.isExternalModuleReference(node)) argument = node.expression;
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) argument = node.argument.literal;
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      argument = node.arguments[0];
      if (!argument || !ts.isStringLiteralLike(argument)) {
        throw new Error(`${file}: computed module dependency cannot be checked; use a literal import`);
      }
    }
    if (argument && ts.isStringLiteralLike(argument)) imports.push(argument.text);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return imports;
}

/** Browser applications: no server code, sources at the top of the workspace, features apart from each other. */
const webApps = ["apps/web", "apps/admin"];

function context(path) {
  const [group, workspace, folder, feature] = path.split("/");
  if (group === "apps" && workspace === "api" && folder === "src") {
    return path.split("/").length > 4 ? `api:${feature}` : "api:bootstrap";
  }
  if (group === "apps" && workspace === "worker" && folder === "src") {
    return path.split("/").length > 4 ? `worker:${feature}` : "worker:bootstrap";
  }
  if (webApps.includes(`${group}/${workspace}`)) return folder === "features" ? `${workspace}:${feature}` : `${workspace}-shell:${folder}`;
  return `${group}/${workspace}`;
}

function cycles(graph) {
  const done = new Set();
  const active = new Set();
  const errors = [];
  function visit(node) {
    if (active.has(node)) {
      const path = [...active];
      errors.push(`cycle: ${[...path.slice(path.indexOf(node)), node].join(" -> ")}`);
      return;
    }
    if (done.has(node)) return;
    active.add(node);
    for (const target of graph.get(node) ?? []) visit(target);
    active.delete(node);
    done.add(node);
  }
  for (const node of graph.keys()) visit(node);
  return errors;
}

function inspect(root) {
  const errors = [];
  const units = new Map();
  const fileGraph = new Map();
  const moduleGraph = new Map();
  const edges = (graph, a, b) => {
    if (!graph.has(a)) graph.set(a, new Set());
    graph.get(a).add(b);
  };
  const local = (file) => relative(root, file).split(sep).join("/");
  for (const group of ["apps", "packages"]) {
    for (const entry of readdirSync(join(root, group), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const unit = `${group}/${entry.name}`;
      const dir = join(root, unit);
      const manifest = join(dir, "package.json");
      const pkg = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")) : {};
      units.set(pkg.name ?? `@folio/${entry.name}`, { unit, dir, pkg });
    }
  }
  function workspacePolicy(from, dest, report, subpath) {
    // The worker runs the owners' handlers through one entry point of the API package; nothing else crosses.
    const workerEntry = from === "apps/worker" && dest === "apps/api" && (!subpath || subpath === "worker");
    if (dest.startsWith("apps/") && !workerEntry) report("application internals are private");
    if (
      [...webApps, "packages/api-client", "packages/contracts", "packages/events"].includes(from) &&
      ["packages/database", "packages/config"].includes(dest)
    )
      report("server infrastructure in a client or contract");
    const sharedDependencies = {
      "packages/config": [],
      "packages/contracts": [],
      "packages/events": ["packages/contracts"],
      "packages/database": ["packages/config"],
      "packages/api-client": ["packages/contracts"],
    };
    if (sharedDependencies[from] && !sharedDependencies[from].includes(dest))
      report("shared package depends on a higher layer");
  }
  for (const { unit, dir, pkg } of units.values()) {
    for (const name of Object.keys({
      ...pkg.dependencies,
      ...pkg.optionalDependencies,
      ...pkg.peerDependencies,
    })) {
      const dest = units.get(name)?.unit;
      if (dest) {
        edges(moduleGraph, unit, dest);
        workspacePolicy(unit, dest, (message) => errors.push(`${unit}/package.json: ${message}: ${name}`));
      }
    }
    const config = join(dir, "tsconfig.json");
    const options = existsSync(config)
      ? ts.parseJsonConfigFileContent(ts.readConfigFile(config, ts.sys.readFile).config, ts.sys, dir).options
      : { moduleResolution: ts.ModuleResolutionKind.Bundler };
    const sourceDir = webApps.includes(unit) ? dir : join(dir, "src");
    if (!existsSync(sourceDir)) continue;
    for (const file of sources(sourceDir)) {
      const from = local(file);
      const owner = context(from);
      if (
        owner === "api:bootstrap" &&
        !["main.ts", "app.ts", "generate-openapi.ts", "worker.ts"].includes(from.split("/").at(-1))
      ) {
        errors.push(`${from}: place production code inside its owning context`);
      }
      for (const spec of dependencies(file)) {
        const report = (message) => errors.push(`${from}: ${message}: ${spec}`);
        const [, name, subpath] = /^(@folio\/[^/]+)(?:\/(.+))?$/.exec(spec) ?? [];
        if (name) {
          const target = units.get(name);
          if (!target) {
            report("unknown workspace package");
            continue;
          }
          workspacePolicy(unit, target.unit, report, subpath ?? ".");
          if (from.endsWith("/public.ts") && name === "@folio/database")
            report("persistence import in public interface");
          // BR-PLT-001 (D22): only Platform creates the process's pool; contexts receive it by injection.
          if (name === "@folio/database" && !subpath && /^(api|worker):/.test(owner) && !owner.endsWith(":platform"))
            report("connection pool outside Platform");
          const key = subpath ? `./${subpath}` : ".";
          if (!Object.hasOwn(target.pkg.exports ?? {}, key)) report("use an explicit package export");
          if (
            name === "@folio/database" &&
            subpath?.startsWith("schema") &&
            (subpath === "schema" || owner !== `api:${subpath.slice("schema/".length)}`)
          )
            report("foreign or aggregate table schema");
          edges(moduleGraph, owner, target.unit);
          continue;
        }
        if (
          [...webApps, "packages/contracts", "packages/api-client", "packages/events"].includes(unit) &&
          /^(?:@nestjs\/|pg$|drizzle-orm(?:\/|$)|ioredis$|bullmq$|node:)/.test(spec)
        )
          report("server dependency in browser-safe code");
        if (from.endsWith("/public.ts") && /^(?:pg$|drizzle-orm(?:\/|$))/.test(spec))
          report("persistence import in public interface");
        if (/^(?:pg|ioredis|bullmq)$/.test(spec) && /^(api|worker):/.test(owner) && !owner.endsWith(":platform"))
          report("connection pool outside Platform");
        const resolved = ts.resolveModuleName(spec, file, options, ts.sys).resolvedModule?.resolvedFileName;
        if (!resolved && !spec.startsWith(".")) continue;
        const to = local(resolved ?? resolve(dirname(file), spec));
        if (to.split("/").includes("node_modules")) {
          if (spec.startsWith(".")) report("use the package entry point");
          continue;
        }
        if (to.split("/").includes("dist")) report("compiled output import in source");
        const destUnit = to.split("/").slice(0, 2).join("/");
        if (destUnit !== unit) {
          report("cross-workspace path must use a public package export");
          continue;
        }
        if (to.split("/").includes("tests") || (!webApps.includes(unit) && !to.startsWith(`${unit}/src/`))) {
          report("production source depends on a fixture or tooling");
        }
        const dest = context(to);
        if (owner !== dest) {
          edges(moduleGraph, owner, dest);
          if (owner.startsWith("api:")) {
            const publicFile = /^apps\/api\/src\/[^/]+\/public\.ts$/.test(to);
            const wiring =
              /^apps\/api\/src\/[^/]+\/module\.ts$/.test(to) &&
              (["apps/api/src/app.ts", "apps/api/src/worker.ts"].includes(from) || from.endsWith("/module.ts"));
            if (!publicFile && !wiring) report("private API context import");
          }
          if (/^(web|admin):/.test(owner) && /^(web|admin):/.test(dest) && !to.endsWith("/public.ts"))
            report("private web feature import");
          if (owner.startsWith("worker:") && dest.startsWith("worker:") && !to.endsWith("/public.ts")) {
            const wiring =
              to.endsWith("/module.ts") &&
              (from === "apps/worker/src/main.ts" || from.endsWith("/module.ts"));
            if (!wiring) report("private worker module import");
          }
          if (/^(web|admin)-shell:components$/.test(owner) && /^(web|admin):/.test(dest))
            report("shared UI depends on a feature");
        }
        edges(fileGraph, from, to);
      }
    }
  }
  return [...errors, ...cycles(moduleGraph), ...cycles(fileGraph)];
}

test("production dependencies respect context, workspace and schema ownership", () => {
  assert.deepEqual(inspect(repo), []);
});

/**
 * BR-PLT-009: outbound HTTP goes through `platform/safe-http.ts`. Returns each server file that uses a raw network
 * client: a `fetch` call or an import of `node:http`, `node:https`, `node:net`, `node:tls` or an HTTP client package.
 */
export function rawNetworkUsers(root) {
  const banned = /^(?:node:)?(?:http|https|net|tls|http2)$|^(?:undici|axios|got|node-fetch|superagent|request|ky)(?:\/|$)/;
  const found = [];
  for (const dir of ["apps/api/src", "apps/worker/src"]) {
    if (!existsSync(join(root, dir))) continue;
    for (const file of sources(join(root, dir))) {
      const text = readFileSync(file, "utf8");
      const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
      let uses = dependencies(file).some((spec) => banned.test(spec));
      const visit = (node) => {
        if (
          ts.isCallExpression(node) &&
          ((ts.isIdentifier(node.expression) && node.expression.text === "fetch") ||
            (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "fetch" && /^(globalThis|window|self)$/.test(node.expression.expression.getText(ast))))
        )
          uses = true;
        ts.forEachChild(node, visit);
      };
      visit(ast);
      if (uses) found.push(relative(root, file).split(sep).join("/"));
    }
  }
  return found.sort();
}

test("outbound HTTP only through the safe client (BR-PLT-009)", () => {
  assert.deepEqual(rawNetworkUsers(repo), [
    // Not HTTP: ClamAV's own protocol, to the one address the operator sets. No address comes from a user or a tenant.
    "apps/api/src/files/scanner.ts",
    // The email adapter is the specified exception (Platform §15): SMTP, or the local mail catcher's API.
    "apps/api/src/platform/mail.ts",
    // Servers, not clients: the metrics endpoint, the operator console's port and the worker's health checks listen; they call nothing.
    "apps/api/src/platform/metrics.ts",
    "apps/api/src/platform/portal.ts",
    "apps/api/src/platform/runtime.ts",
    "apps/api/src/platform/safe-http.ts",
  ]);
});

test("the outbound HTTP rule catches fetch, node:https and client packages", (t) => {
  const root = mkdtempSync(join(tmpdir(), "folio-egress-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  write("apps/api/src/a/fetches.ts", "export const go = () => fetch('https://example.com');\n");
  write("apps/api/src/a/global.ts", "export const go = () => globalThis.fetch('https://example.com');\n");
  write("apps/api/src/b/https.ts", "import { request } from 'node:https';\nexport { request };\n");
  write("apps/api/src/b/net.ts", "import net from 'net';\nexport { net };\n");
  write("apps/worker/src/c/axios.ts", "import axios from 'axios';\nexport { axios };\n");
  write("apps/api/src/d/clean.ts", "export const fetched = (x: { fetch(): void }) => x.fetch();\n");
  assert.deepEqual(rawNetworkUsers(root), [
    "apps/api/src/a/fetches.ts", "apps/api/src/a/global.ts", "apps/api/src/b/https.ts", "apps/api/src/b/net.ts", "apps/worker/src/c/axios.ts",
  ]);
});

/**
 * BR-TEN-038: only Tenancy decides who sees and chooses what. Returns `file: rule` for each API file outside Tenancy
 * that compares a workspace role by name or builds an owner condition itself instead of `RecordScope.condition`.
 */
export function scopeBypasses(root) {
  const rules = [
    [/\.role\s*[!=]==\s*"(?:OWNER|ADMIN|MANAGER|REP|CUSTOM)"|"(?:OWNER|ADMIN|MANAGER|REP|CUSTOM)"\s*[!=]==\s*[\w.]*\.role\b/, "role-name comparison"],
    [/inArray\(\s*[\w.]*[oO]wnerMembershipId\b|\.membershipIds\b/, "owner condition outside Tenancy"],
  ];
  const found = [];
  const dir = join(root, "apps/api/src");
  if (!existsSync(dir)) return found;
  for (const file of sources(dir)) {
    const path = relative(root, file).split(sep).join("/");
    if (path.startsWith("apps/api/src/tenancy/")) continue;
    const text = readFileSync(file, "utf8");
    for (const [pattern, rule] of rules) if (pattern.test(text)) found.push(`${path}: ${rule}`);
  }
  return found.sort();
}

test("visibility and assignment are decided by Tenancy alone (BR-TEN-038)", () => {
  assert.deepEqual(scopeBypasses(repo), []);
});

test("the scope rule catches role names and hand-built owner conditions", (t) => {
  const root = mkdtempSync(join(tmpdir(), "folio-scope-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  write("apps/api/src/a/role.ts", "export const admin = (c: { role: string }) => c.role === \"ADMIN\";\n");
  write("apps/api/src/a/reversed.ts", "export const rep = (c: { role: string }) => \"REP\" !== c.role;\n");
  write("apps/api/src/b/owner.ts", "export const q = (s: any, t: any) => inArray(t.ownerMembershipId, s.ids);\n");
  write("apps/api/src/b/ids.ts", "export const q = (s: any) => s.membershipIds;\n");
  write("apps/api/src/tenancy/scope.ts", "export const ok = (c: { role: string }) => c.role === \"OWNER\";\n");
  write("apps/api/src/c/clean.ts", "export const ok = (s: any, t: any) => s.condition(t.ownerMembershipId); export const worker = (role: string) => role === \"worker\";\n");
  assert.deepEqual(scopeBypasses(root), [
    "apps/api/src/a/reversed.ts: role-name comparison",
    "apps/api/src/a/role.ts: role-name comparison",
    "apps/api/src/b/ids.ts: owner condition outside Tenancy",
    "apps/api/src/b/owner.ts: owner condition outside Tenancy",
  ]);
});

test("member addresses for delivery stay out of request handling", () => {
  const users = [...sources(join(repo, "apps/api/src"))]
    .filter((file) => /DeliveryAddresses|emailOf/.test(readFileSync(file, "utf8")))
    .map((file) => relative(repo, file).split(sep).join("/"))
    .sort();
  // A new user of these is a decision: it must be delivery code that only the worker runs.
  assert.deepEqual(users, [
    "apps/api/src/auth/directory.ts",
    "apps/api/src/billing/notice-mail.ts",
    "apps/api/src/engagement/reminder-delivery.ts",
    "apps/api/src/tenancy/delivery.ts",
    "apps/api/src/tenancy/erasure-mail.ts",
    "apps/api/src/tenancy/module.ts",
    "apps/api/src/tenancy/public.ts",
  ]);
});

test("boundary rules accept public calls and reject private, cyclic and foreign schema dependencies", (t) => {
  const root = mkdtempSync(join(tmpdir(), "folio-boundaries-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function put(path, content) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  put(
    "packages/database/package.json",
    JSON.stringify({ name: "@folio/database", exports: { "./schema/auth": "./dist/schema/auth.js" } }),
  );
  put("apps/api/src/auth/public.ts", "export type Account = {id:string};");
  put("apps/api/src/auth/private.ts", "export const value = 1;");
  put("apps/api/src/tasks/public.ts", "export interface Task { id:string }");
  put(
    "apps/api/tsconfig.json",
    JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@identity/*": ["src/auth/*"] } } }),
  );
  put("apps/api/src/tasks/service.ts", "import type {Account} from '../auth/public.js';");
  put("apps/worker/src/main.ts", "import './relay/module.js';");
  put("apps/worker/src/relay/module.ts", "export class RelayModule {}");
  assert.deepEqual(inspect(root), []);
  // BR-PLT-001: Platform may create the pool and Redis client; any other context may not.
  put(
    "packages/database/package.json",
    JSON.stringify({ name: "@folio/database", exports: { ".": "./dist/pool.js", "./schema/auth": "./dist/schema/auth.js" } }),
  );
  put("apps/api/src/platform/database.ts", "import 'ioredis'; import '@folio/database';");
  assert.deepEqual(inspect(root), []);
  put("apps/api/src/auth/pool.ts", "import 'ioredis'; import 'pg'; import '@folio/database';");
  assert.equal(inspect(root).filter((v) => v.includes("connection pool outside Platform")).length, 3);
  rmSync(join(root, "apps/api/src/auth/pool.ts"));
  // The worker starts through the API package's one exported entry; any other path into it is refused.
  put("apps/api/package.json", JSON.stringify({ name: "@folio/api", exports: { "./worker": "./dist/worker.js", "./other": "./dist/other.js" } }));
  put("apps/worker/package.json", JSON.stringify({ name: "@folio/worker", dependencies: { "@folio/api": "workspace:*" } }));
  put("apps/worker/src/main.ts", "import './relay/module.js'; import '@folio/api/worker';");
  assert.deepEqual(inspect(root), []);
  put("apps/worker/src/extra.ts", "import '@folio/api/other'; import '@folio/api';");
  put("apps/web/lib/server.ts", "import '@folio/api/worker';");
  put("apps/api/src/auth/queue.ts", "import 'bullmq';");
  const crossings = inspect(root);
  assert.equal(crossings.filter((v) => v.includes("application internals are private")).length, 3, crossings.join("\n"));
  assert.equal(crossings.filter((v) => v.includes("connection pool outside Platform")).length, 1);
  for (const path of ["apps/worker/src/extra.ts", "apps/web/lib/server.ts", "apps/api/src/auth/queue.ts"]) rmSync(join(root, path));
  // The platform admin's app keeps the same rules, and takes nothing from the CRM's.
  put("apps/admin/package.json", JSON.stringify({ name: "@folio/admin" }));
  put("apps/admin/features/audit/page.ts", "import '../shell/session'; import '@folio/database'; import 'node:fs'; import '../../../web/lib/api';");
  put("apps/admin/features/shell/session.ts", "export const id = 1;");
  put("apps/admin/components/ui.ts", "import '../features/shell/session';");
  const admin = inspect(root).filter((v) => v.startsWith("apps/admin/")).join("\n");
  for (const rule of ["private web feature import", "server infrastructure in a client", "server dependency in browser-safe code", "cross-workspace path", "shared UI depends on a feature"]) assert.ok(admin.includes(rule), admin);
  rmSync(join(root, "apps/admin"), { recursive: true });
  put("apps/worker/src/mail/handler.ts", "import '../relay/private.js';");
  put("apps/worker/src/relay/private.ts", "export const id = 1;");
  put("apps/api/src/auth/public.ts", "export { users } from '@folio/database/schema/auth';");
  put("apps/api/src/auth/consumer.ts", "export type {Task} from '../tasks/public.js';");
  put(
    "apps/api/src/tasks/service.ts",
    `
    import type {Account} from '../auth/public.js';
    export {value} from '@identity/private';
    import('@folio/database/schema/auth');
    require('@folio/database/src/pool');
  `,
  );
  put(
    "apps/web/features/tasks/query.ts",
    "import '../../../api/src/auth/private'; import '@folio/database/schema/auth';",
  );
  const violations = inspect(root).join("\n");
  for (const rule of [
    "private API context import",
    "foreign or aggregate table schema",
    "explicit package export",
    "cross-workspace path",
    "server infrastructure",
    "cycle: api:",
  ])
    assert.ok(violations.includes(rule), violations);
  assert.match(violations, /private API context import: @identity\/private/);
  assert.match(violations, /private worker module import/);
  assert.match(violations, /persistence import in public interface/);
  put("apps/api/src/auth/a.ts", "import './b.js';");
  put("apps/api/src/auth/b.ts", "import './a.js';");
  assert.match(inspect(root).join("\n"), /cycle: apps\/api\/src\/auth\/[ab]\.ts/);
  put("apps/api/src/tasks/dynamic.ts", "const name = getModuleName(); import(name);");
  assert.throws(() => inspect(root), /computed module dependency/);
});
