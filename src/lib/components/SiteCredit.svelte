<script lang="ts">
  import { pageLink } from "$lib/link";
  import logo from "$lib/assets/edtechathon-logo.svg";

  const link =
    "text-[13px] text-ink-soft no-underline hover:text-accent hover:underline underline-offset-4";
</script>

<footer class="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5">
  <a
    href="https://teacher.dev"
    target="_blank"
    rel="noopener noreferrer"
    class="inline-flex items-center gap-2 {link}"
  >
    <img src={logo} alt="" width="24" height="24" />
    Built by teacher.dev
  </a>
  <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- pageLink() wraps resolve() -->
  <a href={pageLink("/about")} class={link}>about</a>
  <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- pageLink() wraps resolve() -->
  <a href={pageLink("/privacy")} class={link}>privacy</a>
</footer>
