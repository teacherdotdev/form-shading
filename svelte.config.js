import adapter from "@sveltejs/adapter-static";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";

// SINGLE_FILE=1 builds one self-contained HTML file (see scripts/build-single.ts):
// hash routing so it works from file://, with all JS and CSS inlined.
const single = process.env.SINGLE_FILE === "1";

export default {
  preprocess: vitePreprocess(),
  kit: single
    ? {
        adapter: adapter({ pages: "build-single", assets: "build-single" }),
        router: { type: "hash" },
        output: { bundleStrategy: "inline" },
      }
    : { adapter: adapter() },
};
