import "reflect-metadata";
import { readRuntimeEnv } from "@folio/config/env";
import { Database } from "../platform/public.js";
import { createVerifiedAccount, OperatorInputError } from "./operator.js";

/**
 * Operator commands, run on the server over SSH:
 *   node apps/api/dist/auth/operator-command.js create-smoke-account
 *   node apps/api/dist/auth/operator-command.js create-demo-account
 * read the name, email and password from the environment (SMOKE_NAME, SMOKE_EMAIL, SMOKE_PASSWORD, or the same with
 * DEMO_), never from arguments, so the password stays out of shell history and process listings. Prints no secret.
 * Exit 0 when the account exists afterwards, 1 on invalid input or failure, 2 on an unknown command.
 */
const commands = {
  "create-smoke-account": { prefix: "SMOKE", defaultName: "Smoke Test", label: "Smoke-test account" },
  "create-demo-account": { prefix: "DEMO", defaultName: "Demo Owner", label: "Demo account" },
} as const;

async function main(command: string | undefined) {
  const spec = command !== undefined && Object.hasOwn(commands, command) ? commands[command as keyof typeof commands] : undefined;
  if (!spec) {
    console.error(`Usage: node apps/api/dist/auth/operator-command.js ${Object.keys(commands).join(" | ")}`);
    return 2;
  }
  readRuntimeEnv(process.env);
  const database = new Database();
  try {
    const result = await createVerifiedAccount(database, {
      name: process.env[`${spec.prefix}_NAME`] || spec.defaultName,
      email: process.env[`${spec.prefix}_EMAIL`] ?? "",
      password: process.env[`${spec.prefix}_PASSWORD`] ?? "",
    });
    console.log(
      result.status === "created"
        ? `${spec.label} created and verified.`
        : "An account with this email already exists; nothing was changed.",
    );
    return 0;
  } catch (error) {
    console.error(error instanceof OperatorInputError ? error.message : "Could not create the account.");
    return 1;
  } finally {
    await database.onApplicationShutdown();
  }
}

process.exitCode = await main(process.argv[2]);
