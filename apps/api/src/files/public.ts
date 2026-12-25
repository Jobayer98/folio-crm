// Files' public interface. Other contexts import only from here.
// A module that receives or writes files answers for their parent through `FileParents`, keeps each one with
// `FileIntake.store` and `register`, and shows it by `statusOf`.
export { FileParents, type FileParent, type FileParentRef } from "./parents.js";
export { FileIntake, type NewFile, type StoredFile } from "./intake.js";
export { Files, statusOf, type FileStatusView } from "./files.js";
// Reads the one file of a multipart request on its way to `FileIntake.store`.
export { expectedBytes, receiveFile } from "./upload.js";
export { UploadFileForm } from "./types.js";
// The platform's console counts what a business has, never what it is.
export { storedBytes } from "./intake.js";
