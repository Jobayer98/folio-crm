import { once } from "node:events";
import { createServer } from "node:net";

/** The ports above 1023 that `fetch` and browsers refuse to connect to, whatever listens there. */
export const refusedPorts = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

/**
 * A free port that `fetch` and browsers connect to. Port 0 alone can give a refused one where the system picks from
 * low numbers, as Windows may, and the test then fails with "fetch failed" or ERR_UNSAFE_PORT.
 */
export async function freePort() {
  for (;;) {
    const server = createServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address();
    server.close();
    await once(server, "close");
    if (!refusedPorts.has(port)) return port;
  }
}
