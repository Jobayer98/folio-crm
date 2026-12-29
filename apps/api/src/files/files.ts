import type { Readable } from "node:stream";
import { fileExtension, fileTypes, type FileScanStatus, type ListFilesQuery, type RenameFileInput } from "@folio/contracts/files";
import { files } from "@folio/database/schema/files";
import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { BlobNotFound, BlobStore, Database, apiError, idempotent, log, notFound, type BlobKey, type Transaction } from "../platform/public.js";
import { assertOpen, MemberDirectory, isAdministrator, resolveActor, type ActorContext } from "../tenancy/public.js";
import { decodeCursor, encodeCursor, fingerprint } from "./cursor.js";
import { FileIntake, type FileRow, type StoredFile } from "./intake.js";
import { FileParentAccess, type FileParentRef } from "./parents.js";
import { FileSettling, auditTarget } from "./settling.js";
import type { FileListResponse, StorageUsage, StoredFileView } from "./types.js";

type Access = Awaited<ReturnType<FileParentAccess["of"]>>;

const DEFAULT_PAGE = 25;
const now = sql`statement_timestamp()`;
const shown = notInArray(files.scanStatus, ["UPLOADING", "PENDING_DELETE"]);
const forbidden = () => apiError(403, "FORBIDDEN", "You do not have permission to do this.");
const archived = () => apiError(409, "RECORD_ARCHIVED", "This record is archived. Restore it first.");
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This file changed since you loaded it. Reload and try again.");

/** An upload's body as the controller reads it: hands the one file to `store` and answers once all of the body was right. */
export interface IncomingFile {
  expectedBytes: number | undefined;
  receive(store: (name: string, body: Readable) => Promise<StoredFile>, discard: (stored: StoredFile) => Promise<void>): Promise<StoredFile>;
}

/**
 * The files of a record. Whoever sees the record sees them and downloads those the scanner
 * found clean; whoever may edit it adds files, and renames or deletes them, as may the member who uploaded one. An
 * archived record's files stay as they are until it is restored; only an Owner or Admin may still delete them.
 */
@Injectable()
export class Files {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(BlobStore) private readonly blobs: BlobStore,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(FileParentAccess) private readonly parents: FileParentAccess,
    @Inject(FileIntake) private readonly intake: FileIntake,
    @Inject(FileSettling) private readonly settling: FileSettling,
  ) {}

  /** A record's files, newest first, and whether this member may add to them. */
  async list(actor: ActorContext, parent: FileParentRef, query: ListFilesQuery): Promise<FileListResponse> {
    const limit = query.limit ?? DEFAULT_PAGE;
    const filter = fingerprint({ parent: parent.type, of: parent.id });
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, filter, (value) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(value) && !Number.isNaN(Date.parse(value))) : undefined;
    return this.run(actor, async (tx) => {
      const access = await this.parents.of(tx, actor, parent);
      const rows = await tx
        .select({ file: files, position: sql<string>`to_char(${files.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` })
        .from(files)
        .where(
          and(
            eq(files.workspaceId, actor.workspaceId),
            eq(files.parentType, parent.type),
            eq(files.parentId, parent.id),
            shown,
            position ? sql`(${files.createdAt}, ${files.id}) < (${position.value}::timestamptz, ${position.id}::uuid)` : undefined,
          ),
        )
        .orderBy(desc(files.createdAt), desc(files.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        data: await this.views(actor, page.map(({ file }) => file), access),
        nextCursor: rows.length > limit && last ? encodeCursor(actor.workspaceId, filter, { value: last.position, id: last.file.id }) : null,
        upload: { offered: this.intake.offered, allowed: this.intake.offered && access.editable && !access.archived, maxBytes: this.intake.limits.fileBytes },
      };
    });
  }

  /** Attaches one file. Repeating the request with its key and the same file returns the first one. */
  async upload(actor: ActorContext, parent: FileParentRef, key: string, incoming: IncomingFile): Promise<{ status: number; body: { data: StoredFileView } }> {
    const { workspaceId, membershipId } = actor;
    const mayAdd = async (tx: Transaction) => {
      const caller = await this.caller(tx, actor);
      return { caller, access: await this.editable(tx, caller, parent) };
    };
    // Refused before the body is read, so that nobody sends a large file to hear no.
    await this.run(actor, mayAdd);
    const { expectedBytes } = incoming;
    const stored = await incoming.receive(
      (name, body) => this.intake.store({ workspaceId, parent, name, origin: "UPLOADED", membershipId, expectedBytes }, body),
      (file) => this.intake.discard(file),
    );
    let result: { status: number; body: { data: StoredFileView } };
    try {
      const input = { parentType: parent.type, parentId: parent.id, name: stored.name, size: stored.size, sha256: stored.sha256 };
      result = await this.run(actor, (tx) =>
        idempotent(tx, { scope: { kind: "MEMBERSHIP", id: membershipId, workspaceId }, operation: "uploadFile", key, input }, async () => {
          const { caller, access } = await mayAdd(tx);
          const row = await this.intake.register(tx, stored, { type: "MEMBER", workspaceId, membershipId });
          return { status: 201, body: { data: await this.view(caller, row, access) } };
        }),
      );
    } catch (error) {
      await this.intake.discard(stored);
      throw error;
    }
    // A repeat brought the same bytes once more.
    if (result.body.data.id !== stored.id) await this.intake.discard(stored);
    return result;
  }

  /** A clean file's bytes. 404 for a missing file and for one of a record the member cannot see; 409 until it is clean. */
  async download(actor: ActorContext, fileId: string): Promise<{ name: string; type: string; size: number; body: Readable }> {
    const row = await this.run(actor, async (tx) => (await this.visible(tx, await this.caller(tx, actor), fileId)).row);
    // What came with a message or belongs to a quote is part of that, not of the files on records.
    assertOpen(actor, row.parentType === "MESSAGE" ? "conversations" : row.parentType === "QUOTE" ? "sales_operations" : "files");
    if (row.scanStatus !== "CLEAN" || !row.blobKey || !row.detectedType) {
      throw apiError(409, "FILE_NOT_CLEAN", "This file can't be downloaded: it has not passed the malware check.", { status: row.scanStatus });
    }
    try {
      return { name: row.name, type: row.detectedType, size: row.byteSize, body: await this.blobs.getStream(row.blobKey as BlobKey) };
    } catch (error) {
      if (!(error instanceof BlobNotFound)) throw error;
      log.error("A file's bytes are missing.", { workspaceId: actor.workspaceId, errorCode: "BLOB_NOT_FOUND" });
      throw notFound();
    }
  }

  async rename(actor: ActorContext, fileId: string, input: RenameFileInput): Promise<StoredFileView> {
    return this.run(actor, async (tx) => {
      const { caller, row, access } = await this.changeable(tx, actor, fileId, input.expectedVersion);
      if (access.archived) throw archived();
      if (row.scanStatus === "INFECTED") throw apiError(409, "FILE_NOT_CLEAN", "This file was blocked. You can only delete it.", { status: row.scanStatus });
      const extension = fileExtension(input.name);
      // The ending decides what opens the file on the reader's computer, so it keeps saying what the content is.
      if (!extension || fileTypes[extension] !== row.detectedType) {
        throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { name: `Keep the ending .${fileExtension(row.name) ?? ""}` });
      }
      if (input.name === row.name) return this.view(caller, row, access);
      const [renamed] = await tx.update(files).set({ name: input.name, version: row.version + 1, updatedAt: now }).where(only(row)).returning();
      if (!renamed) throw notFound();
      await this.audit(tx, caller, "file.renamed", row, { name: { old: row.name, new: input.name } });
      return this.view(caller, renamed, access);
    });
  }

  /** The file is gone for everyone at once; its bytes go right after, or with the next sweep. */
  async delete(actor: ActorContext, fileId: string, expectedVersion: number): Promise<void> {
    const removed = await this.run(actor, async (tx) => {
      const { caller, row, access } = await this.changeable(tx, actor, fileId, expectedVersion);
      if (access.archived && !isAdministrator(caller)) throw archived();
      await tx.update(files).set({ scanStatus: "PENDING_DELETE", version: row.version + 1, updatedAt: now }).where(only(row));
      await this.audit(tx, caller, "file.deleted", row, { name: row.name, size: row.byteSize, type: row.detectedType });
      return row;
    });
    await this.settling.tryRemove(removed);
  }

  /** Another round of scans for a file the scanner could not check. */
  async rescan(actor: ActorContext, fileId: string): Promise<StoredFileView> {
    return this.run(actor, async (tx) => {
      const caller = await this.caller(tx, actor);
      const { row: seen } = await this.visible(tx, caller, fileId);
      const access = await this.editable(tx, caller, { type: seen.parentType, id: seen.parentId });
      const [row] = await tx
        .update(files)
        .set({ scanStatus: "PENDING", scanAttempts: 0, updatedAt: now })
        .where(and(only(seen), eq(files.scanStatus, "FAILED")))
        .returning();
      if (!row) throw apiError(409, "SCAN_NOT_FAILED", "This file's check did not fail. Its latest status is shown.", { status: seen.scanStatus });
      this.database.afterCommit(() => this.settling.queueScan(row));
      return this.view(caller, row, access);
    });
  }

  /** For an Owner or Admin: what the workspace's files take and may take. */
  usage(actor: ActorContext): Promise<StorageUsage> {
    if (!isAdministrator(actor)) throw forbidden();
    return this.run(actor, (tx) => this.intake.usage(tx, actor.workspaceId));
  }

  private run<T>(actor: ActorContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.database.run({ workspaceId: actor.workspaceId }, work);
  }

  /** Re-reads the caller in this transaction, so a member demoted since the request began acts with current rights. */
  private async caller(tx: Transaction, actor: ActorContext) {
    const caller = await resolveActor(tx, actor);
    if (caller.membershipId !== actor.membershipId) throw notFound();
    return caller;
  }

  /** What the caller may do with the record, which is locked and which they may change now. */
  private async editable(tx: Transaction, caller: ActorContext, parent: FileParentRef): Promise<Access> {
    const access = await this.parents.of(tx, caller, parent, true);
    if (!access.editable) throw forbidden();
    if (access.archived) throw archived();
    return access;
  }

  /** The file and what the caller may do with its record; 404 when they cannot see the record. */
  private async visible(tx: Transaction, caller: ActorContext, fileId: string, lock = false) {
    const query = tx.select().from(files).where(and(eq(files.workspaceId, caller.workspaceId), eq(files.id, fileId), shown));
    const [row] = await (lock ? query.for("update") : query);
    if (!row) throw notFound();
    return { row, access: await this.parents.of(tx, caller, { type: row.parentType, id: row.parentId }) };
  }

  private async changeable(tx: Transaction, actor: ActorContext, fileId: string, expectedVersion: number) {
    const caller = await this.caller(tx, actor);
    const { row, access } = await this.visible(tx, caller, fileId, true);
    if (!access.editable && row.uploadedByMembershipId !== caller.membershipId) throw forbidden();
    if (row.version !== expectedVersion) throw versionConflict();
    return { caller, row, access };
  }

  private async view(actor: ActorContext, row: FileRow, access: Access): Promise<StoredFileView> {
    const [view] = await this.views(actor, [row], access);
    if (!view) throw new Error("One row has one view.");
    return view;
  }

  private async views(actor: ActorContext, rows: FileRow[], access: Access): Promise<StoredFileView[]> {
    const people = await this.members.describeMembers(actor, rows.flatMap((row) => (row.uploadedByMembershipId ? [row.uploadedByMembershipId] : [])));
    return rows.map((row) => {
      const mayChange = access.editable || row.uploadedByMembershipId === actor.membershipId;
      return {
        id: row.id,
        name: row.name,
        size: row.byteSize,
        type: row.detectedType ?? "",
        origin: row.origin,
        scanStatus: row.scanStatus as FileScanStatus,
        uploadedBy: row.uploadedByMembershipId ? { membershipId: row.uploadedByMembershipId, name: people.get(row.uploadedByMembershipId)?.name ?? null } : null,
        createdAt: row.createdAt.toISOString(),
        version: row.version,
        can: {
          rename: mayChange && !access.archived && row.scanStatus !== "INFECTED",
          delete: mayChange && (!access.archived || isAdministrator(actor)),
          rescan: access.editable && !access.archived && row.scanStatus === "FAILED",
        },
      };
    });
  }

  private audit(tx: Transaction, caller: ActorContext, action: string, row: FileRow, changes: Record<string, unknown>) {
    return append(tx, { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }, {
      action,
      entityType: "file",
      entityId: row.id,
      changes: { ...changes, target: auditTarget(row) },
    });
  }
}

const only = (row: FileRow) => and(eq(files.workspaceId, row.workspaceId), eq(files.id, row.id));

/** A file as the module that registered it may show it. */
export interface FileStatusView {
  name: string;
  size: number;
  type: string | null;
  status: FileScanStatus;
}

/**
 * Where these files are, for the module that registered them: it offers a download only when the status is `CLEAN`.
 * The caller has checked that the reader may see the parent.
 */
export async function statusOf(tx: Transaction, workspaceId: string, ids: readonly string[]): Promise<Map<string, FileStatusView>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: files.id, name: files.name, size: files.byteSize, type: files.detectedType, status: files.scanStatus })
    .from(files)
    .where(and(eq(files.workspaceId, workspaceId), inArray(files.id, [...new Set(ids)]), shown));
  return new Map(rows.map(({ id, status, ...row }) => [id, { ...row, status: status as FileScanStatus }]));
}
