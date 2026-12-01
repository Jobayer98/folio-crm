import { writeFile } from "node:fs/promises";
import { createApp, openapi } from "./app.js";

const app = await createApp();
try {
  await writeFile(new URL("../../../docs/openapi.json", import.meta.url), `${JSON.stringify(openapi(app), null, 2)}\n`);
} finally {
  await app.close();
}
