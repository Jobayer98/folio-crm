import { createServer, type IncomingMessage, type Server } from "node:http";
import { isIP } from "node:net";
import type { INestApplication } from "@nestjs/common";
import type { Request, RequestHandler } from "express";
import { errorReference } from "./request-context.js";

const PREFIX = /^\/api\/v1\/operator(?:\/|$)/i;
const fromPortal = new WeakSet<IncomingMessage>();

/** Whether a request came in on the operator console's own port. */
export const isPortal = (req: IncomingMessage) => fromPortal.has(req);

/**
 * Serves the operator console's API on a port of its own, which only the console's web app reaches. The public port
 * answers 404 for the same paths, so nothing that can reach the CRM can reach the console, whatever its headers say.
 */
export async function servePortal(app: INestApplication, host: string, port: number): Promise<Server> {
  const handle = app.getHttpAdapter().getInstance() as (req: IncomingMessage, res: unknown) => void;
  const server = createServer((req, res) => {
    fromPortal.add(req);
    handle(req, res);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  app.getHttpServer().once("close", () => {
    server.close();
    server.closeIdleConnections();
  });
  return server;
}

/** The client's address when it is a real one, for storing. A zone name after `%` says nothing outside this machine. */
export function clientAddress(req: Request): string | null {
  const address = (req.ip ?? "").split("%")[0] ?? "";
  return isIP(address) ? address : null;
}

/** Each port serves its own paths: the console's port the console alone, the public port everything else. */
export const separatePorts: RequestHandler = (req, res, next) => {
  if (PREFIX.test(req.path) === isPortal(req)) return next();
  res.setHeader("Cache-Control", "no-store");
  res.status(404).json({ error: { code: "NOT_FOUND", message: "Not found.", requestId: errorReference() } });
};
