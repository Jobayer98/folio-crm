import { HttpException, Injectable, type OnApplicationShutdown } from "@nestjs/common";
import { createDatabase } from "@folio/database";
import { readOperatorConsole } from "@folio/config/env";
import type { Transaction } from "./database.js";
import { unavailable } from "./errors.js";
import { observers } from "./queries.js";

/**
 * The operator console's own connections, as `folio_operator`: a role with rights on the console's tables and on the
 * columns of others that a grant names, and on no record of a customer. A small pool of its own, so that a slow page of
 * the console never takes a connection from the CRM.
 */
@Injectable()
export class OperatorDatabase implements OnApplicationShutdown {
  private connection?: ReturnType<typeof createDatabase>;

  /** False where the console is not set up; background work for it then has nothing to do. */
  get configured() {
    return readOperatorConsole(process.env) !== null;
  }

  /** One transaction. An HTTP error rolls back and passes on as it is; any other failure reads as unavailable. */
  async run<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    try {
      this.connection ??= createDatabase(process.env, "operator", observers);
      return await this.connection.db.transaction(work);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw unavailable(error);
    }
  }

  async onApplicationShutdown() {
    await this.connection?.close();
  }
}
