<script lang="ts">
  import logo from "$lib/assets/edtechathon-logo.svg";
  import DocPage from "$lib/components/DocPage.svelte";
  import { APP_NAME, SUPPORT_EMAIL } from "$lib/site";

  const card = "mb-6 rounded-2xl border border-rule bg-panel p-6 shadow-sm";
  const link = "font-semibold text-accent underline-offset-4 hover:underline";
</script>

<svelte:head>
  <title>About · {APP_NAME}</title>
</svelte:head>

<DocPage
  title="About {APP_NAME}"
  lede="A classroom reference for shading: move a light around a simple form and see where light and shadow fall, drawn with hatching, cross-hatching, stippling or blending."
>
  <section class={card}>
    <div class="mb-3 flex items-center gap-3">
      <img src={logo} alt="" class="size-10" />
      <h2 class="text-xl font-bold">From the EdTech-a-thon</h2>
    </div>
    <p class="leading-relaxed text-ink-soft">
      {APP_NAME} is a project from the
      <a
        href="https://edtechathon.com"
        target="_blank"
        rel="noopener noreferrer"
        class={link}>EdTech-a-thon</a
      >, a community of builders making free tools for classrooms.
    </p>
  </section>

  <section class={card}>
    <h2 class="mb-3 text-xl font-bold">Our promise</h2>
    <p class="leading-relaxed text-ink-soft">
      Zero paywalls. Zero ads. Zero tracking of personal data.
    </p>
  </section>

  <section class={card}>
    <h2 class="mb-3 text-xl font-bold">Feedback &amp; ideas</h2>
    <p class="mb-4 leading-relaxed text-ink-soft">
      We'd love to hear from you. Tell us what's working, what's not, or pitch
      us an idea for a tool you wish existed.
    </p>
    <a
      href="mailto:{SUPPORT_EMAIL}?subject={encodeURIComponent(APP_NAME)}"
      class="inline-block rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-white hover:bg-ink-soft"
      >Email us</a
    >
  </section>
</DocPage>
