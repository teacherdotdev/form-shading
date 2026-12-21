import { resolve } from "$app/paths";

/**
 * A link to one of the app's own pages. The single-file build
 * (scripts/build-single.ts) uses hash routing from file://, where `resolve`
 * points at the folder instead of the file, so it links by hash alone.
 */
export function pageLink(path: "/" | "/about" | "/privacy"): string {
  return import.meta.env.VITE_SINGLE_FILE === "1" ? `#${path}` : resolve(path);
}
