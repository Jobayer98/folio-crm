import "reflect-metadata";
import { readOperatorConsole } from "@folio/config/env";
import { OperatorDatabase } from "../platform/public.js";
import { CommandRefused, inviteFirstSuperAdmin, recoverSuperAdmin, resetSecuritySettings } from "./super-admin.js";

/**
 * Commands for the people who run the server:
 *   node apps/api/dist/operator-console/super-admin-command.js invite-first     OPERATOR_NAME, OPERATOR_EMAIL
 *   node apps/api/dist/operator-console/super-admin-command.js recover          OPERATOR_EMAIL, OPERATOR_REASON
 *   node apps/api/dist/operator-console/super-admin-command.js reset-security   OPERATOR_REASON
 * Values come from the environment, never from arguments. The first two print one link that works once: whoever opens it
 * first becomes this Super Admin, so give it to that person only and do not keep the output. The last one puts the
 * security settings back to their defaults, for when the allowed networks keep everybody out.
 * Exit 0 when done, 1 when refused or failed, 2 on an unknown command.
 */
const commands = {
  "invite-first": async (database: OperatorDatabase) =>
    `Open this link once, within 72 hours:\n${await inviteFirstSuperAdmin(database, { name: process.env.OPERATOR_NAME ?? "", email: process.env.OPERATOR_EMAIL ?? "" })}`,
  recover: async (database: OperatorDatabase) =>
    `Open this link once, within 30 minutes:\n${await recoverSuperAdmin(database, { email: process.env.OPERATOR_EMAIL ?? "", reason: process.env.OPERATOR_REASON ?? "" })}`,
  "reset-security": async (database: OperatorDatabase) =>
    (await resetSecuritySettings(database, { reason: process.env.OPERATOR_REASON ?? "" }))
      ? "The security settings are back to their defaults: every network may reach the platform admin again. Sign in as usual."
      : "The security settings are at their defaults already; nothing was changed.",
};

async function main(name: string | undefined) {
  if (name === undefined || !Object.hasOwn(commands, name)) {
    console.error(`Usage: node apps/api/dist/operator-console/super-admin-command.js ${Object.keys(commands).join(" | ")}`);
    return 2;
  }
  const database = new OperatorDatabase();
  try {
    if (!readOperatorConsole(process.env)) throw new CommandRefused("The operator console is off: set OPERATOR_DB_PASSWORD first.");
    console.log(await commands[name as keyof typeof commands](database));
    return 0;
  } catch (error) {
    // `run` wraps what it does not know; the refusal is then the cause.
    const refusal = [error, (error as { cause?: unknown }).cause].find((e) => e instanceof CommandRefused);
    console.error(refusal ? (refusal as Error).message : "The command failed; nothing was changed.");
    return 1;
  } finally {
    await database.onApplicationShutdown();
  }
}

process.exitCode = await main(process.argv[2]);
