// Builds every mockup page from src/ and copies the icon sprite into each. Run: node build.mjs
import { writeFileSync, readFileSync, existsSync } from "node:fs";
const sprite = readFileSync(new URL("./assets/icons.svg", import.meta.url), "utf8").trim();
const mods = ["pages-sales", "pages-customers", "pages-workspace", "pages-settings", "pages-roles", "pages-integrations", "pages-w1", "pages-w2", "pages-w3", "pages-w4", "pages-e1", "pages-e2", "pages-e3", "pages-operator", "pages-auth", "pages-index"];
let n = 0;
for (const m of mods) {
  if (!existsSync(new URL(`./src/${m}.mjs`, import.meta.url))) continue;
  const { pages } = await import(`./src/${m}.mjs`);
  for (const [file, html] of Object.entries(pages)) {
    writeFileSync(new URL("./" + file, import.meta.url), html.replace("<!--icons:start--><!--icons:end-->", `<!--icons:start-->\n${sprite}\n<!--icons:end-->`));
    n++;
  }
}
console.log("built", n, "pages");
