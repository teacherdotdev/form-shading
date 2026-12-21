import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vitest/config";

// The single-file build (SINGLE_FILE=1) uses hash routing, which refuses page
// options, so drop the root layout's `prerender`/`ssr` there.
const dropPageOptions: Plugin = {
  name: "single-file-drop-page-options",
  enforce: "pre",
  transform(_code, id) {
    if (id.endsWith("/src/routes/+layout.ts")) return "export {};";
  },
};

export default defineConfig({
  plugins: [
    ...(process.env.SINGLE_FILE === "1" ? [dropPageOptions] : []),
    tailwindcss(),
    sveltekit(),
  ],
  test: { include: ["src/**/*.test.ts"] },
});
