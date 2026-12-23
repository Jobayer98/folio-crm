import { open, readFile } from "node:fs/promises";

/** A completed erasure as the file outside the database keeps it: the workspace's ID and times, nothing else. */
export interface ErasureRecord {
  workspaceId: string;
  requestedAt: string;
  startedAt: string;
  completedAt: string;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isTime = (value: unknown) => typeof value === "string" && !Number.isNaN(Date.parse(value));

/** Every listed erasure, one per workspace. A missing file lists none; a line that cannot be read is an error. */
export async function readErasureRecords(file: string): Promise<ErasureRecord[]> {
  const text = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  const records = new Map<string, ErasureRecord>();
  for (const [index, line] of text.split("\n").entries()) {
    if (!line.trim()) continue;
    let record: ErasureRecord | undefined;
    try {
      record = JSON.parse(line) as ErasureRecord;
    } catch {}
    if (!record || !uuid.test(record.workspaceId) || ![record.requestedAt, record.startedAt, record.completedAt].every(isTime)) {
      throw new Error(`The erasure file cannot be read at line ${index + 1}.`);
    }
    records.set(record.workspaceId, record);
  }
  return [...records.values()];
}

/** Adds the erasure to the end of the file, on disk when this returns. One that is listed already is not added again. */
export async function appendErasureRecord(file: string, record: ErasureRecord): Promise<void> {
  if ((await readErasureRecords(file)).some(({ workspaceId }) => workspaceId === record.workspaceId)) return;
  const handle = await open(file, "a", 0o600);
  try {
    const { workspaceId, requestedAt, startedAt, completedAt } = record;
    await handle.appendFile(`${JSON.stringify({ workspaceId, requestedAt, startedAt, completedAt })}\n`);
    await handle.sync();
  } finally {
    await handle.close();
  }
}
