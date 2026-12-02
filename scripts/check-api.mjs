import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const bundle = "docs/openapi/generated/openapi.json";
const dir = mkdtempSync(join(tmpdir(), "folio-api-check-"));
try {
  const expected = join(dir, "openapi.json");
  execFileSync(
    process.execPath,
    ["node_modules/@redocly/cli/bin/cli.js", "bundle", "docs/openapi/openapi.yaml", "-o", expected],
    { stdio: "inherit" },
  );
  const read = (path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
  assert.ok(read(expected) === read(bundle), "Stale bundle. Run pnpm api:bundle and pnpm api:generate.");
  // Migration bridge: CI also regenerates the Nest document from all mounted controllers.
  // Replace this inventory with runtime route discovery when Swagger serves the bundle.
  const legacy = JSON.parse(read("docs/openapi.json"));
  const contract = JSON.parse(read(bundle));
  function inventory(doc) {
    return Object.fromEntries(
      Object.entries(doc.paths).flatMap(([path, item]) =>
        Object.entries(item)
          .filter(([method]) => /^(get|post|put|patch|delete|options|head|trace)$/.test(method))
          .map(([method, op]) => [`${method} ${path}`, op.operationId]),
      ),
    );
  }
  assert.deepEqual(inventory(contract), inventory(legacy), "Documented and implemented operations differ");
  function resolve(doc, value) {
    if (Array.isArray(value)) return value.map((entry) => resolve(doc, entry));
    if (!value || typeof value !== "object") return value;
    if (value.$ref) {
      const target = value.$ref
        .slice(2)
        .split("/")
        .reduce((node, key) => node[key], doc);
      return resolve(doc, target);
    }
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !["description", "example", "examples"].includes(key))
        .map(([key, child]) => [key, resolve(doc, child)]),
    );
  }
  for (const [name, schema] of Object.entries(legacy.components.schemas)) {
    assert.deepEqual(resolve(contract, contract.components.schemas[name]), resolve(legacy, schema), name);
  }
  assert.deepEqual(
    resolve(contract, contract.components.securitySchemes),
    resolve(legacy, legacy.components.securitySchemes),
  );
  for (const [path, item] of Object.entries(legacy.paths)) {
    for (const [method, before] of Object.entries(item)) {
      const after = contract.paths[path][method];
      assert.deepEqual(after.security, before.security ?? legacy.security, path);
      for (const key of ["parameters", "requestBody"]) {
        const fallback = key === "parameters" ? [] : undefined;
        assert.deepEqual(
          resolve(contract, after[key] ?? fallback),
          resolve(legacy, before[key] ?? fallback),
          path,
        );
      }
      assert.deepEqual(Object.keys(after.responses).sort(), Object.keys(before.responses).sort(), path);
      for (const [status, response] of Object.entries(before.responses)) {
        assert.deepEqual(
          resolve(contract, after.responses[status]).content,
          resolve(legacy, response).content,
          path,
        );
      }
    }
  }
  console.log(
    "Bundle reproduced. Operation inventory, wire schemas and security match the migration baseline.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
