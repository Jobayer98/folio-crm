import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ref = process.argv[2];
if (!ref) throw new Error("Supply the reviewed Git revision: pnpm api:diff <base-sha>");
const sha = execFileSync("git", ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`], {
  encoding: "utf8",
}).trim();
// The public API has a stricter rule of its own: it may only gain things.
execFileSync(process.execPath, ["scripts/public-api.mjs", "check", sha], { stdio: "inherit" });
const bundle = "docs/openapi/generated/openapi.json";
const tree = execFileSync("git", ["ls-tree", "--name-only", sha, "--", bundle], { encoding: "utf8" }).trim();
const baseline = execFileSync("git", ["show", `${sha}:${tree || "docs/openapi.json"}`], { maxBuffer: 1 << 26 });
const dir = mkdtempSync(join(tmpdir(), "folio-api-diff-"));
try {
  writeFileSync(join(dir, "base.json"), baseline);
  copyFileSync(bundle, join(dir, "revision.json"));
  const result = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--network",
      "none",
      "-v",
      `${dir}:/spec:ro`,
      "tufin/oasdiff@sha256:5e6d21b8a51c7154c8a50ea794bec1e6e5b1a5f9d4e3fded3637391b9ff75da2",
      "breaking",
      "/spec/base.json",
      "/spec/revision.json",
      "--fail-on",
      "ERR",
    ],
    { stdio: "inherit" },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
