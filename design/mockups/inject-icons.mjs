// Copies assets/icons.svg into every mockup page between the icons markers, so pages work from file:// too.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
const sprite = readFileSync(new URL("./assets/icons.svg", import.meta.url), "utf8").trim();
for (const f of readdirSync(new URL(".", import.meta.url)).filter((n) => n.endsWith(".html"))) {
  const p = new URL("./" + f, import.meta.url);
  const s = readFileSync(p, "utf8");
  const out = s.replace(/<!--icons:start-->[\s\S]*?<!--icons:end-->/, `<!--icons:start-->\n${sprite}\n<!--icons:end-->`);
  if (out !== s) { writeFileSync(p, out); console.log("icons ->", f); }
}
