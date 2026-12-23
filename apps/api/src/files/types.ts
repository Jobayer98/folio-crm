import { fileScanStatuses, maxFileName, type FileScanStatus } from "@folio/contracts/files";
import { fileOrigins, type FileOrigin } from "@folio/database/schema/files";
import { ApiProperty } from "@nestjs/swagger";

// Swagger mirrors of docs/openapi/modules/files/schemas.yaml for the migration bridge (pnpm api:check).
// Runtime validation uses the Zod schemas in @folio/contracts/files, not these classes.
const uuid = { type: String, format: "uuid" } as const;
const name = { type: String, minLength: 1, maxLength: maxFileName } as const;
const version = { type: "integer", minimum: 1, maximum: 2147483647 } as const;

export class FileRights {
  @ApiProperty({ type: Boolean }) rename!: boolean;
  @ApiProperty({ type: Boolean }) delete!: boolean;
  @ApiProperty({ type: Boolean }) rescan!: boolean;
}
export class FileUploader {
  @ApiProperty(uuid) membershipId!: string;
  @ApiProperty({ type: String, nullable: true }) name!: string | null;
}
const uploader = {
  type: "object",
  nullable: true,
  required: ["membershipId", "name"] as string[],
  properties: { membershipId: { type: "string", format: "uuid" }, name: { type: "string", nullable: true } },
  selfRequired: true,
} as const;
export class StoredFileView {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(name) name!: string;
  @ApiProperty({ type: "integer", minimum: 1 }) size!: number;
  @ApiProperty({ type: String }) type!: string;
  @ApiProperty({ type: String, enum: fileOrigins }) origin!: FileOrigin;
  @ApiProperty({ type: String, enum: fileScanStatuses }) scanStatus!: FileScanStatus;
  @ApiProperty(uploader) uploadedBy!: FileUploader | null;
  @ApiProperty({ type: String, format: "date-time" }) createdAt!: string;
  @ApiProperty(version) version!: number;
  @ApiProperty({ type: FileRights }) can!: FileRights;
}
export class FileUploadRule {
  @ApiProperty({ type: Boolean }) offered!: boolean;
  @ApiProperty({ type: Boolean }) allowed!: boolean;
  @ApiProperty({ type: "integer", minimum: 1 }) maxBytes!: number;
}
export class FileResponse {
  @ApiProperty({ type: StoredFileView }) data!: StoredFileView;
}
export class FileListResponse {
  @ApiProperty({ type: [StoredFileView] }) data!: StoredFileView[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
  @ApiProperty({ type: FileUploadRule }) upload!: FileUploadRule;
}
export class UploadFileForm {
  @ApiProperty({ type: String, format: "binary" }) file!: string;
}
export class RenameFileInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty(name) name!: string;
}
export class StorageUsage {
  @ApiProperty({ type: "integer", minimum: 0 }) usedBytes!: number;
  @ApiProperty({ type: "integer", minimum: 0 }) quotaBytes!: number;
}
export class StorageUsageResponse {
  @ApiProperty({ type: StorageUsage }) data!: StorageUsage;
}
