import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publicApiChanges } from "./public-compat.mjs";

// The public API's contract, apart from the browser API's (docs/openapi/README.md):
//   check [git ref]   lint, bundle freshness, and nothing removed or changed since published.json (and since the ref)
//   bundle            rebuild generated/openapi.json
//   publish           make the current bundle the published one, after the check

const dir = "docs/openapi/public/v1";
const source = `${dir}/openapi.yaml`;
const bundle = `${dir}/generated/openapi.json`;
const published = `${dir}/published.json`;
const redocly = (...args) => execFileSync(process.execPath, ["node_modules/@redocly/cli/bin/cli.js", ...args], { stdio: "inherit" });
const text = (path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");

function additiveSince(name, before) {
  const problems = publicApiChanges(JSON.parse(before), JSON.parse(text(bundle)));
  if (problems.length) throw new Error(`Public API v1 may only gain things. Since ${name}:\n- ${problems.join("\n- ")}`);
  console.log(`Public API v1 only adds to ${name}.`);
}

function check(ref) {
  redocly("lint", source, "--config", "docs/openapi/redocly.yaml");
  const temp = mkdtempSync(join(tmpdir(), "folio-public-api-"));
  try {
    redocly("bundle", source, "-o", join(temp, "openapi.json"));
    if (text(join(temp, "openapi.json")) !== text(bundle)) throw new Error("Stale public bundle. Run pnpm api:public:bundle.");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  additiveSince("the published contract", text(published));
  if (!ref) return;
  const sha = execFileSync("git", ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`], { encoding: "utf8" }).trim();
  // Revisions from before the public API have nothing to compare with.
  if (execFileSync("git", ["ls-tree", "--name-only", sha, "--", published], { encoding: "utf8" }).trim()) {
    additiveSince(`${sha.slice(0, 7)}`, execFileSync("git", ["show", `${sha}:${published}`], { encoding: "utf8", maxBuffer: 1 << 26 }));
  }
}

const [command, ref] = process.argv.slice(2);
try {
  if (command === "bundle") redocly("bundle", source, "-o", bundle);
  else if (command === "check") check(ref);
  else if (command === "publish") {
    check();
    copyFileSync(bundle, published);
  } else throw new Error("Use check, bundle or publish.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
