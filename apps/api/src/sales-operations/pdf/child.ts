import { fileURLToPath } from "node:url";
import { NodeCompiler } from "@myriaddreamin/typst-ts-node-compiler";
import type { PdfDocument } from "./document.js";
import { template } from "./template.js";

// Runs in a process of its own: reads one document as JSON, writes its PDF and ends. A failure is only an exit code, as
// the compiler's messages could quote what the document says.
const fonts = fileURLToPath(new URL("../../../fonts", import.meta.url));

async function main() {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const input = Buffer.concat(chunks).toString("utf8");
  const compiler = NodeCompiler.create({ workspace: fonts, fontArgs: [{ fontPaths: [fonts] }] });
  const compiled = compiler.compile({ mainFileContent: template, inputs: { q: input } });
  if (compiled.hasError() || !compiled.result) return 2;
  const pdf = compiler.pdf(compiled.result, { creationTimestamp: (JSON.parse(input) as PdfDocument).timestamp });
  await new Promise<void>((resolve, reject) => process.stdout.write(pdf, (error) => (error ? reject(error) : resolve())));
  return 0;
}

main().then(
  (code) => process.exit(code),
  () => process.exit(1),
);
