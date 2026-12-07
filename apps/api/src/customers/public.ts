// Customers' public interface (Customers specification §H). Other contexts import only from here (D14).
// Leads shares the duplicate-hint limit (Leads §G) and reads typed phones by the same rule (BR-LEA-011, BR-CUS-013).
export { hintPhone, limitDuplicateHints } from "./records.js";
