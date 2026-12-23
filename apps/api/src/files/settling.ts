import { files } from "@folio/database/schema/files";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, asc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { BlobStore, Database, JobQueues, Jobs, failureCode, log, type BlobKey } from "../platform/public.js";
import { MalwareScanner, type ScanResult } from "./scanner.js";

const SCAN = "files.scan";
/** After this many failed scans a member decides whether to try again (BR-FIL-004). */
export const SCAN_ATTEMPTS = 5;
const SWEEP = 200;
const now = sql`statement_timestamp()`;

/** The record a file belongs to, as the audit log names records. */
export const auditTarget = (file: { parentType: string; parentId: string }) => ({ type: file.parentType.toLowerCase(), id: file.parentId });

interface FileRef {
  workspaceId: string;
  id: string;
}

const only = ({ workspaceId, id }: FileRef) => and(eq(files.workspaceId, workspaceId), eq(files.id, id));

/**
 * What happens to a file after its upload: it is scanned, and its bytes go when it is infected or deleted
 * (BR-FIL-004, BR-FIL-007). The row says what is left to do, so a lost job or a failed removal is taken up again.
 */
@Injectable()
export class FileSettling implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(BlobStore) private readonly blobs: BlobStore,
    @Inject(MalwareScanner) private readonly scanner: MalwareScanner,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(JobQueues) private readonly queues: JobQueues,
  ) {}

  onModuleInit() {
    this.jobs.handle({
      name: SCAN,
      run: (data) => {
        const { workspaceId, fileId } = data as { workspaceId: string; fileId: string };
        return this.scan({ workspaceId, id: fileId });
      },
    });
    this.jobs.every({ name: "files.sweep", everySeconds: 60, run: () => this.sweep() });
  }

  /** Queues the scan of a PENDING file, unless it is queued. */
  async queueScan({ workspaceId, id }: FileRef): Promise<void> {
    await this.queues.restore({ name: SCAN, jobId: `file-scan-${id}`, runAt: new Date(), data: { workspaceId, fileId: id } });
  }

  /** Scans one PENDING file. Throws after a failure that is to be tried again. */
  async scan(file: FileRef): Promise<void> {
    const pending = and(only(file), eq(files.scanStatus, "PENDING"));
    const context = { workspaceId: file.workspaceId };
    const [row] = await this.database.run(context, (tx) => tx.select({ key: files.blobKey }).from(files).where(pending));
    if (!row?.key) return;
    let found: ScanResult;
    try {
      found = await this.scanner.scan(await this.blobs.getStream(row.key as BlobKey));
    } catch (error) {
      const [after] = await this.database.run(context, (tx) =>
        tx
          .update(files)
          .set({ scanAttempts: sql`${files.scanAttempts} + 1`, scanStatus: sql`case when ${files.scanAttempts} + 1 >= ${SCAN_ATTEMPTS} then 'FAILED' else 'PENDING' end`, updatedAt: now })
          .where(pending)
          .returning({ status: files.scanStatus }),
      );
      if (after?.status !== "FAILED") throw error;
      log.error("A file could not be scanned. A member can try it again.", { workspaceId: file.workspaceId, errorCode: failureCode(error) });
      return;
    }
    if (found.clean) {
      await this.database.run(context, (tx) => tx.update(files).set({ scanStatus: "CLEAN", updatedAt: now }).where(pending));
      return;
    }
    const { threat } = found;
    const infected = await this.database.run(context, async (tx) => {
      const [marked] = await tx.update(files).set({ scanStatus: "INFECTED", updatedAt: now }).where(pending).returning();
      if (!marked) return false;
      await append(tx, { type: "SYSTEM", workspaceId: file.workspaceId }, {
        action: "file.scan-infected",
        entityType: "file",
        entityId: file.id,
        changes: { name: marked.name, threat, target: auditTarget(marked) },
      });
      return true;
    });
    if (infected) await this.dropBytes(file, row.key);
  }

  /** Removes the bytes and then the row of a file that is being deleted or was never finished. */
  async remove(file: FileRef & { blobKey: string | null }): Promise<void> {
    if (file.blobKey) await this.blobs.delete(file.blobKey as BlobKey);
    await this.database.run({ workspaceId: file.workspaceId }, (tx) => tx.delete(files).where(and(only(file), inArray(files.scanStatus, ["UPLOADING", "PENDING_DELETE"]))));
  }

  /** As `remove`, for a caller that is done: what fails now, the sweep takes up. */
  async tryRemove(file: FileRef & { blobKey: string | null }): Promise<void> {
    await this.remove(file).catch((error: unknown) => log.warn("A file's removal is left to the next sweep.", { workspaceId: file.workspaceId, errorCode: failureCode(error) }));
  }

  /** Every minute: scans without a job, uploads that never finished, bytes still to remove, and infected files after 30 days. */
  async sweep(): Promise<void> {
    const due = await this.database.run({ systemJob: "file-sweep" }, (tx) =>
      tx
        .select({ workspaceId: files.workspaceId, id: files.id, status: files.scanStatus, blobKey: files.blobKey })
        .from(files)
        .where(
          or(
            eq(files.scanStatus, "PENDING_DELETE"),
            and(eq(files.scanStatus, "UPLOADING"), sql`${files.updatedAt} < now() - interval '1 hour'`),
            and(eq(files.scanStatus, "PENDING"), sql`${files.updatedAt} < now() - interval '1 minute'`),
            and(eq(files.scanStatus, "INFECTED"), or(isNotNull(files.blobKey), sql`${files.updatedAt} < now() - interval '30 days'`)),
          ),
        )
        .orderBy(asc(files.updatedAt))
        .limit(SWEEP),
    );
    for (const file of due) {
      try {
        if (file.status === "PENDING") await this.queueScan(file);
        else if (file.status !== "INFECTED") await this.remove(file);
        else if (file.blobKey) await this.dropBytes(file, file.blobKey);
        else await this.database.run({ workspaceId: file.workspaceId }, (tx) => tx.delete(files).where(and(only(file), eq(files.scanStatus, "INFECTED"))));
      } catch (error) {
        log.warn("A file was not settled in this sweep.", { workspaceId: file.workspaceId, errorCode: failureCode(error) });
      }
    }
  }

  private async dropBytes(file: FileRef, key: string) {
    await this.blobs.delete(key as BlobKey);
    await this.database.run({ workspaceId: file.workspaceId }, (tx) => tx.update(files).set({ blobKey: null }).where(and(only(file), eq(files.scanStatus, "INFECTED"))));
  }
}
