import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const web = new URL("../apps/web/", import.meta.url);

const theme = readFileSync(new URL("app/tailwind.css", web), "utf8");
const named = (kind) => new Set([...theme.matchAll(new RegExp(`^\\s+--${kind}-([\\w-]+):`, "gm"))].map((match) => match[1]));
/** Every match of a pattern in the pages' code, as [file, match]. */
function* uses(pattern) {
  for (const folder of ["app", "components", "features"]) {
    const root = fileURLToPath(new URL(folder, web));
    for (const file of readdirSync(root, { recursive: true }).filter((name) => name.endsWith(".tsx"))) {
      for (const match of readFileSync(`${root}/${file}`, "utf8").matchAll(pattern)) yield [`${folder}/${file}`, match];
    }
  }
}

// The theme holds only the sizes it names, and a class of any other size does nothing without a warning.
test("every named width that a page asks for is in the theme", () => {
  const known = named("container");
  const missing = [];
  for (const [file, [name, size]] of uses(/(?<![\w-])(?:max-w|min-w)-([a-z0-9]*[a-z][a-z0-9-]*)/g)) {
    if (!known.has(size) && !["full", "none", "screen", "min", "max", "fit", "px"].includes(size)) missing.push(`${file}: ${name}`);
  }
  assert.ok(known.size > 5);
  assert.deepEqual(missing, []);
});

test("every screen size that a page asks for is in the theme", () => {
  const known = named("breakpoint");
  const missing = [];
  for (const [file, [, size]] of uses(/["'`\s](?:max-)?(xs|sm|md|lg|xl|[2-9]xl):[a-z[!-]/g)) if (!known.has(size)) missing.push(`${file}: ${size}`);
  assert.ok(known.size > 2);
  assert.deepEqual(missing, []);
});
