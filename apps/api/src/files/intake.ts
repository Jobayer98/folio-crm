import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { readBlobDir, readFileLimits } from "@folio/config/env";
import { cleanFileName, fileExtension, maxFileName, maxFilesPerRecord, type FileType } from "@folio/contracts/files";
import { files, type FileOrigin } from "@folio/database/schema/files";
import { Inject, Injectable } from "@nestjs/common";
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { append, type AuditActor } from "../audit/public.js";
import { BlobNotFound, BlobStore, BlobTooLarge, Database, Entitlements, apiError, blobKey, type BlobKey, type Transaction } from "../platform/public.js";
import { ContentCheck, FileRefused } from "./detect.js";
import type { FileParentRef } from "./parents.js";
import { MalwareScanner } from "./scanner.js";
import { FileSettling, auditTarget } from "./settling.js";

export type FileRow = typeof files.$inferSelect;

/** Stored bytes that belong to no record yet: `register` attaches them, `discard` removes them. */
export interface StoredFile {
  id: string;
  workspaceId: string;
  parent: FileParentRef;
  name: string;
  type: FileType;
  size: number;
  sha256: string;
  blobKey: BlobKey;
}

export interface NewFile {
  workspaceId: string;
  parent: FileParentRef;
  name: string;
  origin: FileOrigin;
  /** Who uploads it, for `UPLOADED` only. */
  membershipId?: string;
  /** What the sender says the size is, to refuse early; the real size decides. */
  expectedBytes?: number | undefined;
}

const notAllowed = (reason: string) => apiError(400, "FILE_TYPE_NOT_ALLOWED", `This file can't be attached. ${reason}`, { file: reason });
const tooLarge = (limit: number) => apiError(413, "PAYLOAD_TOO_LARGE", `A file may have at most ${Math.floor(limit / 1024 / 1024)} MB.`, { limit: String(limit) });
const now = sql`statement_timestamp()`;

/**
 * The one way in for every file: members' uploads, attachments of received messages and
 * documents Folio writes. `store` runs outside any unit of work, checks what the content is and keeps the bytes;
 * `register` then attaches them inside the caller's unit of work. Bytes that are never registered are swept away.
 */
@Injectable()
export class FileIntake {
  readonly limits = readFileLimits(process.env);
  private readonly hasStore = readBlobDir(process.env) !== null;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(BlobStore) private readonly blobs: BlobStore,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
    @Inject(MalwareScanner) private readonly scanner: MalwareScanner,
    @Inject(FileSettling) private readonly settling: FileSettling,
  ) {}

  /** Whether this server takes files: it has a place to keep them and a scanner to check them (BR-FIL-004). */
  get offered(): boolean {
    return this.hasStore && this.scanner.available;
  }

  /** Whether this server can keep files that Folio writes itself, which need no scanner. */
  get keeps(): boolean {
    return this.hasStore;
  }

  /**
   * Checks and keeps `body`. `before` runs in the unit of work that reserves the space, for the caller's own checks.
   * Throws 400 `FILE_TYPE_NOT_ALLOWED` or `INVALID_INPUT`, 402 or 409 without room, 413 past the size limit and 503
   * `FILES_UNAVAILABLE`; then nothing is kept.
   */
  async store(file: NewFile, body: Readable, before: (tx: Transaction) => Promise<void> = async () => {}): Promise<StoredFile> {
    if (!(file.origin === "GENERATED" ? this.keeps : this.offered)) throw apiError(503, "FILES_UNAVAILABLE", "Files can't be attached on this server.");
    const name = cleanFileName(file.name);
    if (!name || Array.from(name).length > maxFileName) throw apiError(400, "INVALID_INPUT", "Check the file's name and try again.", { file: `The file needs a name of at most ${maxFileName} characters.` });
    const extension = fileExtension(name);
    if (!extension) throw notAllowed("Use a PDF, an image, a text or CSV file, or a Word, Excel or PowerPoint file.");
    const expected = Math.max(0, Math.trunc(file.expectedBytes ?? 0));
    if (expected > this.limits.fileBytes) throw tooLarge(this.limits.fileBytes);
    const id = randomUUID();
    const key = blobKey(file.workspaceId, file.origin === "GENERATED" ? "document" : "attachment", id);
    const ref = { id, workspaceId: file.workspaceId, blobKey: key };
    await this.database.run({ workspaceId: file.workspaceId }, async (tx) => {
      await before(tx);
      await this.assertRoom(tx, file.workspaceId, expected, []);
      await tx.insert(files).values({
        id,
        workspaceId: file.workspaceId,
        parentType: file.parent.type,
        parentId: file.parent.id,
        name,
        byteSize: expected,
        blobKey: key,
        origin: file.origin,
        uploadedByMembershipId: file.origin === "UPLOADED" ? file.membershipId : null,
      });
    });
    try {
      const check = new ContentCheck(extension);
      const { bytes, sha256 } = await this.blobs.put(key, Readable.from(check.watch(body), { objectMode: false }), { contentType: "application/octet-stream", maxBytes: this.limits.fileBytes });
      const type = await check.type(() => this.blobs.getStream(key));
      return { ...ref, parent: file.parent, name, type, size: bytes, sha256 };
    } catch (error) {
      await this.settling.tryRemove(ref);
      if (error instanceof FileRefused) throw notAllowed(error.message);
      if (error instanceof BlobTooLarge) throw tooLarge(this.limits.fileBytes);
      throw error;
    }
  }

  /**
   * Attaches a stored file to its record. The caller has checked that the actor may do so and holds the record's lock.
   * Throws 402 or 409 `QUOTA_EXCEEDED` without room and 409 `FILE_LIMIT` when the record is full. Queues the scan once
   * the unit of work commits; a file that Folio wrote itself needs none (BR-FIL-005).
   */
  async register(tx: Transaction, stored: StoredFile, actor: AuditActor): Promise<FileRow> {
    const { workspaceId, id, parent } = stored;
    await this.assertRoom(tx, workspaceId, stored.size, ["UPLOADING"]);
    const kept = await tx.$count(files, and(eq(files.workspaceId, workspaceId), eq(files.parentType, parent.type), eq(files.parentId, parent.id), notInArray(files.scanStatus, ["UPLOADING", "PENDING_DELETE"])));
    if (kept >= maxFilesPerRecord) throw apiError(409, "FILE_LIMIT", `A record can have ${maxFilesPerRecord} files. Delete one you no longer need.`);
    const [row] = await tx
      .update(files)
      .set({
        detectedType: stored.type,
        byteSize: stored.size,
        sha256: stored.sha256,
        scanStatus: sql`case when ${files.origin} = 'GENERATED' then 'CLEAN' else 'PENDING' end`,
        createdAt: now,
        updatedAt: now,
      })
      .where(and(eq(files.workspaceId, workspaceId), eq(files.id, id), eq(files.scanStatus, "UPLOADING")))
      .returning();
    if (!row) throw new Error("The stored file is gone.");
    // What arrives by itself is data, not something a member did.
    if (row.origin !== "RECEIVED") {
      await append(tx, actor, {
        action: "file.uploaded",
        entityType: "file",
        entityId: id,
        changes: { name: row.name, size: row.byteSize, type: row.detectedType, origin: row.origin, target: auditTarget(row) },
      });
    }
    if (row.scanStatus === "PENDING") this.database.afterCommit(() => this.settling.queueScan(row));
    return row;
  }

  /** Removes what `store` kept, when it is not to be registered after all. */
  discard(stored: StoredFile): Promise<void> {
    return this.settling.tryRemove(stored);
  }

  /** A clean file's bytes, for the module that registered it; null when it is gone or not clean. */
  async open(workspaceId: string, fileId: string): Promise<{ type: string; size: number; body: Readable } | null> {
    const [row] = await this.database.run({ workspaceId }, (tx) => tx.select().from(files).where(and(eq(files.workspaceId, workspaceId), eq(files.id, fileId), eq(files.scanStatus, "CLEAN"))));
    if (!row?.blobKey || !row.detectedType) return null;
    try {
      return { type: row.detectedType, size: row.byteSize, body: await this.blobs.getStream(row.blobKey as BlobKey) };
    } catch (error) {
      if (error instanceof BlobNotFound) return null;
      throw error;
    }
  }

  /**
   * Gives up files the caller registered: they are gone for everyone once the unit of work commits, and their bytes right
   * after. With `actor`, the member who decided it, that is in the audit log.
   */
  async release(tx: Transaction, workspaceId: string, ids: readonly string[], actor?: AuditActor): Promise<void> {
    if (ids.length === 0) return;
    const rows = await tx
      .update(files)
      .set({ scanStatus: "PENDING_DELETE", version: sql`${files.version} + 1`, updatedAt: now })
      .where(and(eq(files.workspaceId, workspaceId), inArray(files.id, [...ids]), notInArray(files.scanStatus, ["UPLOADING", "PENDING_DELETE"])))
      .returning();
    for (const row of rows) {
      if (actor) {
        await append(tx, actor, {
          action: "file.deleted",
          entityType: "file",
          entityId: row.id,
          changes: { name: row.name, size: row.byteSize, type: row.detectedType, target: auditTarget(row) },
        });
      }
      this.database.afterCommit(() => this.settling.tryRemove(row));
    }
  }

  /** What the workspace's files take, and how much they may: the plan's number, or this server's when no plan applies. */
  async usage(tx: Transaction, workspaceId: string): Promise<{ usedBytes: number; quotaBytes: number }> {
    return { usedBytes: await used(tx, workspaceId, ["UPLOADING"]), quotaBytes: (await this.entitlements.limit(tx, workspaceId, "storage_bytes")) ?? this.limits.workspaceBytes };
  }

  /** Refuses `adding` bytes the workspace has no room for. One check at a time, so two uploads can't share the last room. */
  private async assertRoom(tx: Transaction, workspaceId: string, adding: number, except: Array<"UPLOADING">) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`files:storage:${workspaceId}`}, 0))`);
    const count = () => used(tx, workspaceId, except);
    if (await this.entitlements.check(tx, workspaceId, "storage_bytes", count, adding)) return;
    const { workspaceBytes } = this.limits;
    if ((await count()) + adding > workspaceBytes) {
      throw apiError(409, "QUOTA_EXCEEDED", "The workspace's file storage is full. Delete files you no longer need.", { limit: String(workspaceBytes) });
    }
  }
}

/** Bytes held by the workspace's files. The bytes of infected files are gone, and those of deleted ones are going. */
async function used(tx: Transaction, workspaceId: string, except: Array<"UPLOADING">): Promise<number> {
  const [row] = await tx
    .select({ bytes: sql<string>`coalesce(sum(${files.byteSize}), 0)` })
    .from(files)
    .where(and(eq(files.workspaceId, workspaceId), notInArray(files.scanStatus, ["INFECTED", "PENDING_DELETE", ...except])));
  return Number(row?.bytes ?? 0);
}

/** `storedBytes`: how much of the workspace's storage is taken, for the platform's daily statistics. */
export const storedBytes = (tx: Transaction, workspaceId: string): Promise<number> => used(tx, workspaceId, []);
