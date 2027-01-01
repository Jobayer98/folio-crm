import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const web = new URL("../apps/web/", import.meta.url);

// The theme holds only the sizes it names, and a class of any other size does nothing without a warning.
test("every named width that a page asks for is in the theme", () => {
  const known = new Set([...readFileSync(new URL("app/tailwind.css", web), "utf8").matchAll(/^\s+--container-([\w-]+):/gm)].map((match) => match[1]));
  const missing = [];
  for (const folder of ["app", "components", "features"]) {
    const root = fileURLToPath(new URL(folder, web));
    for (const file of readdirSync(root, { recursive: true }).filter((name) => name.endsWith(".tsx"))) {
      const names = readFileSync(`${root}/${file}`, "utf8").matchAll(/(?<![\w-])(?:max-w|min-w)-([a-z0-9]*[a-z][a-z0-9-]*)/g);
      for (const [name, size] of names) if (!known.has(size) && !["full", "none", "screen", "min", "max", "fit", "px"].includes(size)) missing.push(`${folder}/${file}: ${name}`);
    }
  }
  assert.ok(known.size > 5);
  assert.deepEqual(missing, []);
});
