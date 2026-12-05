import "reflect-metadata";
import { readRuntimeEnv } from "@folio/config/env";
import { Database } from "../platform/public.js";
import { createVerifiedAccount, OperatorInputError } from "./operator.js";

/**
 * Operator commands, run on the server over SSH (deployment §3, D48):
 *   node apps/api/dist/auth/operator-command.js create-smoke-account
 * reads SMOKE_NAME (default "Smoke Test"), SMOKE_EMAIL and SMOKE_PASSWORD from the environment, never from arguments,
 * so the password stays out of shell history and process listings. Prints no secret. Exit 0 when the account exists
 * afterwards, 1 on invalid input or failure, 2 on an unknown command.
 */
async function main(command: string | undefined) {
  if (command !== "create-smoke-account") {
    console.error("Usage: node apps/api/dist/auth/operator-command.js create-smoke-account");
    return 2;
  }
  readRuntimeEnv(process.env);
  const database = new Database();
  try {
    const result = await createVerifiedAccount(database, {
      name: process.env.SMOKE_NAME ?? "Smoke Test",
      email: process.env.SMOKE_EMAIL ?? "",
      password: process.env.SMOKE_PASSWORD ?? "",
    });
    console.log(
      result.status === "created"
        ? "Smoke-test account created and verified."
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
