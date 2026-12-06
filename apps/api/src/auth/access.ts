import { Inject, Injectable } from "@nestjs/common";
import type { Request } from "express";
import { assertBrowserCommand, sessionCookie } from "./http.js";
import { Sessions } from "./sessions.js";

/** Identity's `authenticate` capability for other contexts (Tenancy specification §H). */
@Injectable()
export class RequestAuthentication {
  constructor(@Inject(Sessions) private readonly sessions: Sessions) {}

  /** Resolves the verified user behind the access cookie, or throws 401 UNAUTHORIZED. */
  async authenticate(req: Request): Promise<{ userId: string }> {
    const { data } = await this.sessions.current(sessionCookie(req, "access"));
    return { userId: data.id };
  }

  /**
   * Requires the configured Origin, a matching CSRF proof and a JSON body without query parameters other than the
   * route's explicitly allowed ones.
   */
  assertBrowserCommand(req: Request, allowedQuery: readonly string[] = []) {
    assertBrowserCommand(req, allowedQuery);
  }
}
