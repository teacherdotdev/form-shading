<script lang="ts">
  import { SUPPORT_EMAIL, APP_NAME } from "$lib/site";

  /**
   * "corner": a round button fixed at the bottom left (wide screens).
   * "header": sits in the page header, so on a phone it never covers controls.
   */
  let {
    placement,
    hidden = false,
  }: {
    placement: "corner" | "header";
    /** Faded out, for Hide controls. */
    hidden?: boolean;
  } = $props();

  let dialog: HTMLDialogElement;
  const titleId = $props.id();

  function open() {
    dialog.showModal();
  }

  // A click on the backdrop lands on the <dialog> itself, not its contents.
  function onBackdrop(e: MouseEvent) {
    if (e.target === dialog) dialog.close();
  }
</script>

<button
  type="button"
  class={[
    "size-10 place-items-center rounded-full text-ink-soft transition-colors hover:bg-accent-soft hover:text-accent",
    placement === "corner"
      ? "fixed bottom-4 left-4 z-30 hidden border border-rule bg-panel shadow-sm lg:grid"
      : "-my-1 ml-auto grid lg:hidden",
    "chrome-fade",
    hidden && "chrome-off",
  ]}
  aria-label="Help"
  aria-haspopup="dialog"
  onclick={open}
>
  <svg
    viewBox="0 0 24 24"
    class="size-[22px]"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="10" />
    <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
    <path d="M12 17h.01" />
  </svg>
</button>

<dialog
  bind:this={dialog}
  onmousedown={onBackdrop}
  aria-labelledby={titleId}
  class="m-auto w-[min(92vw,26rem)] rounded-xl border border-rule bg-panel p-6 text-ink shadow-xl backdrop:bg-ink/40"
>
  <div class="flex items-start justify-between gap-4">
    <h2 id={titleId} class="text-lg font-bold">Need a hand?</h2>
    <button
      type="button"
      class="-mt-1 -mr-2 grid size-8 place-items-center rounded-full text-ink-soft hover:bg-paper hover:text-ink"
      aria-label="Close help"
      onclick={() => dialog.close()}
    >
      <svg
        viewBox="0 0 24 24"
        class="size-5"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        aria-hidden="true"
      >
        <path d="M18 6 6 18M6 6l12 12" />
      </svg>
    </button>
  </div>
  <p class="mt-3 leading-relaxed text-ink-soft">
    If you’re running into trouble or have suggestions, email us at
    <a
      class="font-semibold text-accent underline-offset-4 hover:underline"
      href="mailto:{SUPPORT_EMAIL}?subject={encodeURIComponent(APP_NAME)}"
      >{SUPPORT_EMAIL}</a
    >.
  </p>
</dialog>
