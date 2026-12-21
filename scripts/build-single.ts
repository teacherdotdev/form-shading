// Builds Shading Forms as one self-contained HTML file that can be emailed or
// opened straight from disk: `bun run build:single` writes shading-forms.html.
import { $ } from "bun";
import { readFileSync, writeFileSync } from "node:fs";

await $`vite build`.env({
  ...process.env,
  SINGLE_FILE: "1",
  VITE_SINGLE_FILE: "1",
});

let html = readFileSync("build-single/index.html", "utf8");
const favicon = readFileSync("static/favicon.svg").toString("base64");
html = html.replace(
  /href="[^"]*favicon\.svg"/,
  `href="data:image/svg+xml;base64,${favicon}"`,
);
writeFileSync("shading-forms.html", html);
console.log(`Wrote shading-forms.html (${Math.round(html.length / 1024)} KB)`);
