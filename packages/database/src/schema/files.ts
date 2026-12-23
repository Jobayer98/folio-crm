import { sql } from "drizzle-orm";
import { bigint, check, foreignKey, index, integer, pgTable, smallint, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { workspaceMemberships, workspaces } from "./tenancy.js";

// Files-owned table (MOD-FIL). Row-level security and the role grants live in the migration.
const instant = (name: string) => timestamp(name, { withTimezone: true });

export const fileParentTypes = ["LEAD", "CONTACT", "COMPANY", "DEAL", "MESSAGE", "QUOTE"] as const;
export type FileParentType = (typeof fileParentTypes)[number];

export const fileOrigins = ["UPLOADED", "RECEIVED", "GENERATED"] as const;
export type FileOrigin = (typeof fileOrigins)[number];

/**
 * Where a file is (BR-FIL-004). `UPLOADING` and `PENDING_DELETE` are never shown: the first is written before the bytes,
 * the second is left until they are gone, so that no stored bytes are ever without a row.
 */
export const fileStatuses = ["UPLOADING", "PENDING", "CLEAN", "INFECTED", "FAILED", "PENDING_DELETE"] as const;
export type FileStatus = (typeof fileStatuses)[number];

/** A file of a record. The bytes are in the blob store under `blobKey`. */
export const files = pgTable(
  "files",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    parentType: text("parent_type").$type<FileParentType>().notNull(),
    /** No foreign key: the parent's owner answers for it. */
    parentId: uuid("parent_id").notNull(),
    name: text("name").notNull(),
    /** From the content, never from the browser. Null until it is known. */
    detectedType: text("detected_type"),
    /** While uploading, the space held for it. */
    byteSize: bigint("byte_size", { mode: "number" }).notNull(),
    sha256: text("sha256"),
    /** Null once the bytes of an infected file are gone. */
    blobKey: text("blob_key"),
    origin: text("origin").$type<FileOrigin>().notNull(),
    scanStatus: text("scan_status").$type<FileStatus>().notNull().default("UPLOADING"),
    scanAttempts: smallint("scan_attempts").notNull().default(0),
    uploadedByMembershipId: uuid("uploaded_by_membership_id"),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    /** Guards a rename or delete against someone else's change; scanning leaves it alone. */
    version: integer("version").notNull().default(1),
  },
  (t) => [
    unique("files_tenant_key").on(t.workspaceId, t.id),
    index("files_parent").on(t.workspaceId, t.parentType, t.parentId, t.createdAt.desc(), t.id.desc()),
    // What the worker still has to do; almost every file is CLEAN and not in it.
    index("files_unsettled").on(t.updatedAt).where(sql`${t.scanStatus} <> 'CLEAN'`),
    foreignKey({
      name: "files_uploader_fk",
      columns: [t.workspaceId, t.uploadedByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("files_parent_type", sql`${t.parentType} in ('LEAD', 'CONTACT', 'COMPANY', 'DEAL', 'MESSAGE', 'QUOTE')`),
    check("files_name_bounds", sql`char_length(${t.name}) between 1 and 200 and ${t.name} !~ '[[:cntrl:]/\\\\]' and ${t.name} !~ '^[[:space:]]|[[:space:]]$'`),
    check("files_size", sql`${t.byteSize} >= 0`),
    check("files_origin", sql`${t.origin} in ('UPLOADED', 'RECEIVED', 'GENERATED') and (${t.origin} = 'UPLOADED') = (${t.uploadedByMembershipId} is not null)`),
    check("files_status", sql`${t.scanStatus} in ('UPLOADING', 'PENDING', 'CLEAN', 'INFECTED', 'FAILED', 'PENDING_DELETE')`),
    check("files_known", sql`${t.scanStatus} in ('UPLOADING', 'PENDING_DELETE') or (${t.detectedType} is not null and ${t.byteSize} > 0 and ${t.sha256} ~ '^[0-9a-f]{64}$')`),
    check("files_bytes", sql`${t.blobKey} is not null or ${t.scanStatus} in ('INFECTED', 'PENDING_DELETE')`),
    check("files_attempts", sql`${t.scanAttempts} between 0 and 5`),
    check("files_version", sql`${t.version} >= 1`),
  ],
);
