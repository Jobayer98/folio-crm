import { createServer, type IncomingMessage, type Server } from "node:http";
import { isIP, type Socket } from "node:net";
import type { INestApplication } from "@nestjs/common";
import type { Request, RequestHandler } from "express";
import { errorReference } from "./request-context.js";

const PREFIX = /^\/api\/v1\/operator(?:\/|$)/i;
const fromPortal = new WeakSet<IncomingMessage>();

/** Longer than the web apps and Caddy (2 minutes) keep an unused connection, so that it is not closed under a request they are sending. */
const IDLE_MS = 150_000;

/** Opened in advance by a client, without a request so far. Node does not count these as idle. */
const unused = new WeakMap<Server, Set<Socket>>();

/** Keeps unused connections open for the web apps and the proxy, which use them again. */
export function keepIdleConnections(server: Server) {
  server.keepAliveTimeout = IDLE_MS;
  const waiting = new Set<Socket>();
  unused.set(server, waiting);
  server.on("connection", (socket: Socket) => {
    waiting.add(socket);
    socket.once("close", () => waiting.delete(socket));
  });
  server.on("request", (req) => waiting.delete(req.socket));
}

/** For a server that stops: a connection whose last request is just being answered must not hold it up. */
export function dropIdleConnections(server: Server) {
  // Zero would mean "never".
  server.keepAliveTimeout = 1;
  server.closeIdleConnections();
  // A moment for a request that is just arriving.
  setTimeout(() => {
    for (const socket of unused.get(server) ?? []) socket.destroy();
  }, 1000).unref();
}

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
  keepIdleConnections(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  app.getHttpServer().once("close", () => {
    server.close();
    dropIdleConnections(server);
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
