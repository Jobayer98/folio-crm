// Customers' public interface (Customers specification §H). Other contexts import only from here (D14).
// Leads shares the duplicate-hint limit (Leads §G) and reads typed phones by the same rule (BR-LEA-011, BR-CUS-013).
// Sales attaches companies and contacts to deals through `assertVisible` and shows them through `summaries`.
export { hintPhone, limitDuplicateHints } from "./records.js";
export { assertVisible, summaries, type CustomerIds, type CustomerSummary } from "./references.js";
// Leads converts leads through `assertReusable` and `createForConversion` (Customers §H, M05-C03).
export { assertReusable, createForConversion, type ConversionContactFields } from "./conversion.js";
