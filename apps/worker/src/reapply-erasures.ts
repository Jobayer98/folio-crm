import { reapplyErasures } from "@folio/api/worker";

/**
 * Operator command, a step of every restore: node apps/worker/dist/reapply-erasures.js
 * Exit 0 when no erased workspace is left in the restored database; 1 otherwise, and then nothing may be started.
 */
try {
  const count = await reapplyErasures();
  console.log(count === 0 ? "No erasures are listed." : `Applied again: ${count} ${count === 1 ? "erasure" : "erasures"}.`);
} catch (error) {
  const known = error instanceof Error && /^(Missing |[A-Z_]+ (must|is)|The erasure file)/.test(error.message);
  console.error(known ? error.message : "The erasures could not be applied again. Check the settings and PostgreSQL, and do not start the apps.");
  process.exitCode = 1;
}
