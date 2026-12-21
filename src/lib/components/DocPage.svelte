<script lang="ts">
  import { pageLink } from "$lib/link";
  import type { Snippet } from "svelte";
  import HelpButton from "./HelpButton.svelte";
  import SiteCredit from "./SiteCredit.svelte";

  /** The frame the about and privacy pages share. */
  let {
    title,
    lede,
    children,
  }: { title: string; lede: string; children: Snippet } = $props();
</script>

<div class="flex min-h-dvh flex-col">
  <header class="border-b border-rule bg-panel">
    <div class="mx-auto flex w-full max-w-3xl items-center gap-4 px-4 py-3">
      <!-- eslint-disable svelte/no-navigation-without-resolve -- pageLink() wraps resolve() -->
      <a
        href={pageLink("/")}
        class="mr-auto text-lg font-bold hover:text-accent"
      >
        Shading Forms
      </a>
      <a
        href={pageLink("/")}
        class="text-sm font-semibold text-ink-soft hover:text-accent"
        >Back to the drawing</a
      >
      <!-- eslint-enable svelte/no-navigation-without-resolve -->
      <HelpButton placement="header" />
    </div>
  </header>
  <main class="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
    <h1 class="text-3xl font-bold">{title}</h1>
    <p class="mt-2 mb-8 text-lg text-ink-soft">{lede}</p>
    {@render children()}
  </main>
  <div class="px-4 pt-4 pb-8"><SiteCredit /></div>
</div>
