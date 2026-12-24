import { execFile, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { percentile } from "./dataset.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const exec = promisify(execFile);
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Count, percentiles and maximum of a list of times. */
export function summary(times) {
  const sorted = [...times].sort((a, b) => a - b);
  const ms = (share) => Math.round(percentile(sorted, share) * 10) / 10;
  return { n: sorted.length, p50: ms(0.5), p95: ms(0.95), p99: ms(0.99), max: ms(1) };
}

/** The built service as its own process, so the driver's work is not counted as the server's. `cleanup` stops it. */
export async function start(cleanup, script, ready, env) {
  const child = spawn(process.execPath, [script], { cwd: root, env: { ...process.env, ...env } });
  cleanup.push(() => child.kill());
  let out = "";
  child.stdout.on("data", (chunk) => { if (out.length < 20_000) out += chunk; });
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));
  for (let i = 0; i < 300; i += 1) {
    const found = ready.exec(out);
    if (found) {
      const stop = async () => {
        const gone = new Promise((resolve) => child.once("exit", resolve));
        child.kill();
        await gone;
      };
      return { url: found[1], pid: child.pid, stop };
    }
    await sleep(100);
  }
  throw new Error(`${script} did not start: ${out}`);
}

/** Memory of a process in MB. On Windows its private bytes, because Windows trims the working set of idle processes. */
export async function memoryOf(pid) {
  if (process.platform === "win32") {
    const { stdout } = await exec("powershell", ["-NoProfile", "-Command", `(Get-Process -Id ${pid}).PrivateMemorySize64`]);
    return Math.round(Number(stdout) / 2 ** 20);
  }
  const { stdout } = await exec("ps", ["-o", "rss=", "-p", String(pid)]);
  return Math.round(Number(stdout) / 1024);
}
