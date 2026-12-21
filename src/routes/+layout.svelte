<script lang="ts">
  import "../app.css";
  import HelpButton from "$lib/components/HelpButton.svelte";
  import { view } from "$lib/state/ui.svelte";

  let { children } = $props();
</script>

{@render children()}
<HelpButton placement="corner" hidden={view.controlsHidden} />
