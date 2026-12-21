<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { formHeight } from "$lib/domain/forms";
  import {
    dragOnDome,
    fixedCameraPosition,
    lightFromPosition,
    dot,
    lightPosition,
    normalize,
    smoothstep,
    type Vec3,
  } from "$lib/domain/light";
  import {
    defaultSettings,
    LIGHT_PRESET_VALUES,
    TECHNIQUE_NAMES,
    TECHNIQUES,
    type Settings,
  } from "$lib/domain/settings";
  import { ZONE_NAMES, zoneReport, type Zone } from "$lib/domain/zones";
  import { buildFormCentre } from "$lib/ui/formCentre";
  import { formAndShadow } from "$lib/ui/framing";
  import {
    boxAround,
    centreView,
    easeOut,
    FADE_MS as CHROME_FADE_MS,
    lerpRect,
    PAN_MS,
  } from "$lib/ui/hideControls";
  import { placeLabels, type Side } from "$lib/ui/labels";
  import { layoutPanels, type LaidOutPanel } from "$lib/ui/layout";
  import { Stage, type Rect } from "$lib/render/stage";
  import { settings } from "$lib/state/settings.svelte";
  import {
    hideLightPaths,
    lightPathsShown,
    showLightPaths,
    thumbnails,
    view,
  } from "$lib/state/ui.svelte";
  import CanvasToolbar from "./CanvasToolbar.svelte";

  let container: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let stage: Stage | null = $state(null);
  let width = $state(0);
  let height = $state(0);
  let cameraTick = $state(0);
  let failed = $state(false);

  const layout = $derived(
    layoutPanels(
      width,
      height,
      settings.compare,
      settings.technique,
      view.controlsHidden,
    ),
  );

  // --- Hide controls ----------------------------------------------------------

  // The view is kept as the student set it up: each panel's view keeps the
  // size it had (so the camera, and the form's size on screen, stay the
  // same) and is slid to put the drawing in the middle of the bigger canvas.

  type Size = { width: number; height: number };
  /** Each view's size when the controls were hidden, and its Value scale. */
  let kept: { size: Size; scale: Rect | null }[] = [];
  /**
   * How much wider the canvas grew: the controls laid over it (the toolbar,
   * the notes) stay where they were as they fade, not jumping to the middle.
   */
  let grown = $state(0);
  let widthBefore = 0;
  $effect(() => {
    if (view.controlsHidden) grown = Math.max(0, width - widthBefore);
    else grown = 0;
  });
  /** The slide (and fade) under way, from where each panel was. */
  let move: { from: LaidOutPanel[]; start: number; hiding: boolean } | null =
    $state(null);
  let now = $state(0);
  let moveFrame = 0;

  /** Where the form and its Cast shadow sit within a view this size. */
  function drawingBox(s: Stage, size: Size) {
    const at = { x: 0, y: 0, ...size };
    return boxAround(
      formAndShadow(settings.form, settings.light).map((p) => s.project(p, at)),
    );
  }

  /** The panels with the controls hidden, once the slide is done. */
  const centred = $derived.by((): LaidOutPanel[] => {
    if (!stage || !view.controlsHidden) return [];
    const s = stage;
    return layout.map((p, i) => {
      const size = kept[i]?.size ?? p.view;
      return {
        ...p,
        view: centreView(size, drawingBox(s, size), p.view),
        scale: kept[i]?.scale ?? null,
      };
    });
  });

  /** What is drawn: where the panels are now, part way through any slide. */
  const panels = $derived.by((): LaidOutPanel[] => {
    const to = view.controlsHidden ? centred : layout;
    if (!move) return to;
    const k = easeOut((now - move.start) / PAN_MS);
    const from = move.from;
    const hiding = move.hiding;
    return to.map((p, i) =>
      from[i]
        ? {
            ...p,
            view: lerpRect(from[i].view, p.view, k),
            // The cell slides too (Compare view's captions ride along), and
            // still holds the view at every step.
            cell: lerpRect(from[i].cell, p.cell, k),
            // The Value scale fades where it was.
            scale: hiding ? from[i].scale : p.scale,
          }
        : p,
    );
  });

  /** How visible the controls drawn on the canvas are, as they fade. */
  const chrome = $derived.by(() => {
    if (!move) return view.controlsHidden ? 0 : 1;
    const t = Math.min(1, Math.max(0, (now - move.start) / CHROME_FADE_MS));
    return move.hiding ? 1 - t : t;
  });

  function setControlsHidden(hidden: boolean) {
    if (hidden === view.controlsHidden) return;
    const from = panels;
    widthBefore = width;
    if (hidden)
      kept = from.map((p) => ({
        size: { width: p.view.width, height: p.view.height },
        scale: p.scale,
      }));
    cancelAnimationFrame(moveFrame);
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    now = performance.now();
    move = reduce || !from.length ? null : { from, start: now, hiding: hidden };
    view.controlsHidden = hidden;
    if (move) moveFrame = requestAnimationFrame(stepMove);
  }

  function stepMove(t: number) {
    now = Math.max(now, t);
    if (!move || now - move.start >= Math.max(PAN_MS, CHROME_FADE_MS)) {
      move = null;
      moveFrame = 0;
    } else moveFrame = requestAnimationFrame(stepMove);
  }

  onMount(() => {
    try {
      stage = new Stage(canvas, () => cameraTick++);
    } catch (e) {
      console.error(e);
      failed = true;
      return;
    }
    // The side panel's thumbnails, drawn once the first frame is up.
    const thumbs = setTimeout(() => stage && drawThumbnails(stage), 60);
    const ro = new ResizeObserver(() => {
      width = container.clientWidth;
      height = container.clientHeight;
    });
    ro.observe(container);
    return () => {
      // Leaving the drawing (for About or Privacy) brings the controls back.
      view.controlsHidden = false;
      cancelAnimationFrame(moveFrame);
      clearTimeout(thumbs);
      ro.disconnect();
      stage?.dispose();
    };
  });

  $effect(() => {
    if (!stage) return;
    stage.setRotate(settings.rotate);
  });

  $effect(() => {
    if (!stage || width === 0) return;
    // Read every setting so any change redraws.
    const snapshot = $state.snapshot(settings);
    stage.resize(width, height);
    stage.render(snapshot, panels, lightPathsShown(), chrome);
  });

  /**
   * Close-up swatches of each technique, once per visit (they're cached):
   * its marks where the Sphere turns from light into shadow.
   */
  function drawThumbnails(s: Stage) {
    if (thumbnails.techniques.hatching) return;
    const base: Settings = {
      ...defaultSettings(),
      form: "sphere",
      displayMode: "shaded",
      markSize: "medium",
      light: { ...LIGHT_PRESET_VALUES["top-left"] },
    };
    // The point on the Sphere (centre at height 1) where light turns to
    // shadow that faces the viewer most squarely.
    const toLight = normalize(
      lightPosition(base.light).map((v, i) => v - (i === 1 ? 1 : 0)) as Vec3,
    );
    const toEye = normalize(fixedCameraPosition());
    const along = dot(toEye, toLight);
    const turn = normalize(toEye.map((v, i) => v - along * toLight[i]) as Vec3);
    const on = (n: Vec3, r: number): Vec3 => [n[0] * r, 1 + n[1] * r, n[2] * r];
    // Centred a little into the light, so each swatch runs from the lit side
    // into the Core shadow.
    const middle = normalize(turn.map((v, i) => v + 0.35 * toLight[i]) as Vec3);
    for (const technique of TECHNIQUES)
      thumbnails.techniques[technique] = s.thumbnail(
        { ...base, technique, strokeDirection: "straight" },
        THUMBNAIL_SIZE,
        on(middle, 1),
        0.6,
      );
  }
  const THUMBNAIL_SIZE = 60;

  // Rotate view: dragging the drawing turns the view.
  let turning = $state(false);

  // --- The bulb -------------------------------------------------------------

  const bulbs = $derived.by(() => {
    void cameraTick;
    if (!stage || (view.controlsHidden && !move)) return [];
    const lp = lightPosition(settings.light);
    const hidden = stage.hiddenByForm(lp);
    return panels.map((p) => {
      const at = stage!.project(lp, p.view);
      // A Light outside its panel is pinned to the edge, pointing the way.
      // In the single drawing it may sit up by the Value scale, where its
      // Light path still shows; it always stays clear of the toolbar, and in
      // Compare view of each panel's caption.
      const inset = 22;
      const x = Math.min(
        p.cell.x + p.cell.width - inset,
        Math.max(p.cell.x + inset, at.x),
      );
      const y = Math.min(
        p.view.y + p.view.height - inset,
        Math.max(p.view.y + inset, at.y),
      );
      const outside = x !== at.x || y !== at.y;
      const angle = (Math.atan2(at.y - y, at.x - x) * 180) / Math.PI;
      return { panel: p, x, y, behind: at.behind, hidden, outside, angle };
    });
  });

  let dragging: LaidOutPanel | null = null;

  function onBulbDown(e: PointerEvent, panel: LaidOutPanel) {
    dragging = panel;
    // Dragging the bulb moves it Around and up or down in Height at once.
    showLightPaths("bulb-drag", ["around", "height"]);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  function onBulbMove(e: PointerEvent) {
    if (!dragging || !stage) return;
    const box = canvas.getBoundingClientRect();
    const { origin, direction } = stage.ray(
      e.clientX - box.left,
      e.clientY - box.top,
      dragging.view,
    );
    const current = lightPosition(settings.light);
    const hit = dragOnDome(origin, direction, settings.light.distance, current);
    const next = lightFromPosition(hit, settings.light.brightness);
    settings.light.around = Math.round(next.around) % 360;
    settings.light.height = Math.round(next.height);
  }

  function onBulbUp() {
    dragging = null;
    hideLightPaths("bulb-drag");
  }

  // With keyboard focus on the bulb, the arrow keys move it Around (left and
  // right) and in Height (up and down), so both paths show.
  function onBulbFocus(e: FocusEvent) {
    if ((e.currentTarget as HTMLElement).matches(":focus-visible"))
      showLightPaths("bulb-focus", ["around", "height"]);
  }

  function onBulbKey(e: KeyboardEvent) {
    const step = e.shiftKey ? 15 : 5;
    const l = settings.light;
    if (e.key === "ArrowLeft") l.around = (l.around + step) % 360;
    else if (e.key === "ArrowRight") l.around = (l.around - step + 360) % 360;
    else if (e.key === "ArrowUp") l.height = Math.min(90, l.height + step);
    else if (e.key === "ArrowDown") l.height = Math.max(0, l.height - step);
    else return;
    showLightPaths("bulb-focus", ["around", "height"]);
    e.preventDefault();
  }

  // --- Light labels ---------------------------------------------------------

  // Each label points at a fixed spot on the form (see zones.ts), projected
  // afresh whenever the view or the Light changes, so it rides along with the
  // form. A label fades out while its spot is on the far side of the form.

  interface Point2 {
    x: number;
    y: number;
  }
  interface LabelState {
    zone: Zone;
    at: Point2;
    tag: Point2;
    opacity: number;
  }

  let sides: Partial<Record<Zone, Side>> = {};

  // Which zones show, and where, for this form and Light. Worked out only
  // when those change, not as the view turns.
  const report = $derived(
    settings.lightLabels && !settings.compare
      ? zoneReport(settings.form, $state.snapshot(settings.light))
      : { labels: [], missing: [] },
  );

  /** Zones the fixed view can't show, with why, as a note for students. */
  const missingNotes = $derived(
    settings.rotate
      ? []
      : report.missing.map((m) => `${ZONE_NAMES[m.zone]}: ${m.reason}`),
  );

  const targets = $derived.by((): LabelState[] => {
    void cameraTick;
    if (!stage || settings.compare || !settings.lightLabels) return [];
    const panel = panels[0];
    if (!panel) return [];
    const s = stage;
    const eye = s.eye;
    const centre3 = buildFormCentre(settings.form);
    const c = s.project(centre3, panel.view);
    const top = s.project([0, formHeight(settings.form), 0], panel.view);
    const radius = Math.hypot(top.x - c.x, top.y - c.y) * 1.05;
    // Zones that barely show are left out of the layout altogether.
    const anchors = report.labels.filter((z) => z.shown > 0.05);
    const seen: Partial<Record<Zone, number>> = {};
    const points = anchors.map((z) => {
      const p = s.project(z.point, panel.view);
      seen[z.zone] = z.shown * visibility(z.point, z.normal, eye, p.behind);
      return { zone: z.zone, x: p.x, y: p.y };
    });
    const placed = placeLabels(
      points,
      c,
      radius,
      {
        width,
        top: panel.view.y,
        height: panel.view.y + panel.view.height,
      },
      untrack(() => sides),
    );
    sides = Object.fromEntries(placed.map((l) => [l.zone, l.side]));
    return placed.map((l) => ({
      zone: l.zone,
      at: l.at,
      tag: l.tag,
      opacity: seen[l.zone] ?? 1,
    }));
  });

  function visibility(
    point: Vec3,
    normal: Vec3 | null,
    eye: Vec3,
    behind: boolean,
  ): number {
    if (behind) return 0;
    if (normal === null) return stage?.hiddenByForm(point) ? 0 : 1;
    const toEye = normalize([
      eye[0] - point[0],
      eye[1] - point[1],
      eye[2] - point[2],
    ]);
    return smoothstep(0.0, 0.15, dot(normal, toEye));
  }

  // What is on screen. Labels follow their targets exactly while those move
  // smoothly (so leader lines stay attached as the view turns). When a target
  // jumps (a face label passing to another face, a tag changing side) the
  // label glides there instead, and opacity always eases.

  /** A move bigger than this in one update counts as a jump. */
  const JUMP_PX = 24;
  const GLIDE_MS = 90;
  const FADE_MS = 120;

  interface Live extends LabelState {
    target: LabelState;
    gliding: boolean;
  }
  let live: Live[] = [];
  let labels: LabelState[] = $state([]);
  let raf = 0;
  let lastTime = 0;

  const far = (a: Point2, b: Point2, d: number) =>
    Math.hypot(a.x - b.x, a.y - b.y) > d;
  const toward = (a: Point2, b: Point2, k: number): Point2 => ({
    x: a.x + (b.x - a.x) * k,
    y: a.y + (b.y - a.y) * k,
  });

  $effect(() => {
    const next = targets;
    untrack(() => retarget(next));
  });

  function retarget(next: LabelState[]) {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const old: Partial<Record<Zone, Live>> = Object.fromEntries(
      live.map((l) => [l.zone, l]),
    );
    const out: Live[] = [];
    for (const t of next) {
      const l = old[t.zone];
      delete old[t.zone];
      if (!l) {
        out.push({
          ...t,
          opacity: reduce ? t.opacity : 0,
          target: t,
          gliding: false,
        });
        continue;
      }
      l.target = t;
      if (!reduce && (far(l.at, t.at, JUMP_PX) || far(l.tag, t.tag, JUMP_PX))) {
        l.gliding = true;
      }
      if (reduce || !l.gliding) {
        l.at = t.at;
        l.tag = t.tag;
        l.gliding = false;
      }
      if (reduce) l.opacity = t.opacity;
      out.push(l);
    }
    // Labels that went away fade out where they were.
    for (const l of Object.values(old)) {
      l.target = { ...l.target, opacity: 0 };
      if (reduce) l.opacity = 0;
      out.push(l);
    }
    live = out;
    publish();
    if (!raf) {
      lastTime = performance.now();
      raf = requestAnimationFrame(step);
    }
  }

  function step(now: number) {
    const dt = Math.min(64, now - lastTime);
    lastTime = now;
    const kMove = 1 - Math.exp(-dt / GLIDE_MS);
    const kFade = 1 - Math.exp(-dt / FADE_MS);
    let busy = false;
    for (const l of live) {
      if (l.gliding) {
        l.at = toward(l.at, l.target.at, kMove);
        l.tag = toward(l.tag, l.target.tag, kMove);
        if (!far(l.at, l.target.at, 0.5) && !far(l.tag, l.target.tag, 0.5)) {
          l.at = l.target.at;
          l.tag = l.target.tag;
          l.gliding = false;
        } else busy = true;
      }
      const d = l.target.opacity - l.opacity;
      if (Math.abs(d) < 0.01) l.opacity = l.target.opacity;
      else {
        l.opacity += d * kFade;
        busy = true;
      }
    }
    live = live.filter(
      (l) => l.opacity > 0 || l.target.opacity > 0 || l.gliding,
    );
    publish();
    raf = busy ? requestAnimationFrame(step) : 0;
  }

  function publish() {
    labels = live.map(({ zone, at, tag, opacity }) => ({
      zone,
      at,
      tag,
      opacity,
    }));
  }

  onMount(() => () => cancelAnimationFrame(raf));

  const bulbLabel = $derived(
    `Light: around ${settings.light.around}°, height ${settings.light.height}°. Drag, or use the arrow keys, to move it.`,
  );
</script>

<div bind:this={container} class="relative h-full w-full overflow-hidden">
  <canvas
    bind:this={canvas}
    class="absolute inset-0 h-full w-full"
    class:touch-none={settings.rotate}
    class:cursor-grab={settings.rotate && !turning}
    class:cursor-grabbing={settings.rotate && turning}
    aria-hidden="true"
    onpointerdown={(e) => {
      if (settings.rotate && e.button === 0) turning = true;
    }}
    onpointerup={() => (turning = false)}
    onpointercancel={() => (turning = false)}
    onlostpointercapture={() => (turning = false)}
  ></canvas>
  <p class="sr-only" aria-live="polite">
    Drawing of a {settings.form} shaded with {settings.compare
      ? "all four shading techniques"
      : TECHNIQUE_NAMES[settings.technique]}.
  </p>

  {#if failed}
    <div class="absolute inset-0 grid place-items-center p-6 text-center">
      <p class="max-w-sm text-ink-soft">
        This computer's browser can't draw 3D graphics (WebGL is turned off or
        not supported), so the drawing can't be shown.
      </p>
    </div>
  {/if}

  {#each panels as panel (panel.technique)}
    {#if settings.compare}
      <p
        class="pointer-events-none absolute text-center text-base font-semibold"
        style:left="{panel.cell.x}px"
        style:top="{panel.cell.y + 6}px"
        style:width="{panel.cell.width}px"
      >
        {TECHNIQUE_NAMES[panel.technique]}
      </p>
    {/if}
    {#if panel.scale}
      <span
        class="chrome-fade pointer-events-none absolute -translate-y-1/2 pr-2 text-right text-xs text-ink-soft"
        class:chrome-off={view.controlsHidden}
        style:right="{width - panel.scale.x}px"
        style:top="{panel.scale.y + panel.scale.height / 2}px">Light</span
      >
      <span
        class="chrome-fade pointer-events-none absolute -translate-y-1/2 pl-2 text-xs text-ink-soft"
        class:chrome-off={view.controlsHidden}
        style:left="{panel.scale.x + panel.scale.width}px"
        style:top="{panel.scale.y + panel.scale.height / 2}px">Dark</span
      >
      {#if !settings.compare}
        <span
          class="chrome-fade pointer-events-none absolute -translate-x-1/2 text-[11px] tracking-wide text-ink-soft uppercase"
          class:chrome-off={view.controlsHidden}
          style:left="{panel.scale.x + panel.scale.width / 2}px"
          style:top="{panel.scale.y - 16}px">Value scale</span
        >
      {/if}
    {/if}
  {/each}

  {#if missingNotes.length}
    <ul
      style:right="{12 + grown}px"
      class="chrome-fade pointer-events-none absolute max-w-56 space-y-0.5 text-right text-xs text-ink-soft"
      class:chrome-off={view.controlsHidden}
      style:top="{(panels[0]?.view.y ?? 0) + 4}px"
      aria-label="Light zones not shown"
    >
      {#each missingNotes as note (note)}
        <li>{note}</li>
      {/each}
    </ul>
  {/if}
  <div
    class="chrome-fade pointer-events-none absolute inset-0"
    class:chrome-off={view.controlsHidden}
  >
    {#if labels.length}
      <svg
        class="pointer-events-none absolute inset-0 h-full w-full"
        aria-hidden="true"
      >
        {#each labels as l (l.zone)}
          <g opacity={l.opacity} data-zone={l.zone}>
            <line
              x1={l.at.x}
              y1={l.at.y}
              x2={l.tag.x}
              y2={l.tag.y}
              stroke="#c2410c"
              stroke-width="1.5"
            />
            <circle cx={l.at.x} cy={l.at.y} r="4" fill="#c2410c" />
          </g>
        {/each}
      </svg>
      <ul
        class="pointer-events-none absolute inset-0"
        aria-label="Light labels"
      >
        {#each labels as l (l.zone)}
          <li
            class="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-flag bg-panel px-2.5 py-0.5 text-sm font-semibold whitespace-nowrap text-flag shadow-sm"
            style:left="{l.tag.x}px"
            style:top="{l.tag.y}px"
            style:opacity={l.opacity}
            data-zone={l.zone}
            aria-hidden={l.opacity < 0.5 ? "true" : undefined}
          >
            {ZONE_NAMES[l.zone]}
          </li>
        {/each}
      </ul>
    {/if}
  </div>

  <div
    class="chrome-fade pointer-events-none absolute inset-0"
    class:chrome-off={view.controlsHidden}
  >
    {#each bulbs as b (b.panel.technique + b.panel.cell.x)}
      {#if !b.behind}
        <button
          type="button"
          class="pointer-events-auto absolute grid size-9 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none place-items-center rounded-full active:cursor-grabbing"
          class:opacity-45={b.hidden}
          style:left="{b.x}px"
          style:top="{b.y}px"
          aria-label={bulbLabel}
          onpointerdown={(e) => onBulbDown(e, b.panel)}
          onpointermove={onBulbMove}
          onpointerup={onBulbUp}
          onpointercancel={onBulbUp}
          onkeydown={onBulbKey}
          onfocus={onBulbFocus}
          onblur={() => hideLightPaths("bulb-focus")}
        >
          {#if b.outside}
            <svg
              viewBox="0 0 36 36"
              class="absolute size-9"
              style:transform="rotate({b.angle}deg)"
              aria-hidden="true"
            >
              <path d="M31 18l-6-5v10z" fill="#854d0e" />
            </svg>
          {/if}
          <svg viewBox="0 0 36 36" class="size-9" aria-hidden="true">
            <circle cx="18" cy="18" r="16" fill="#fde68a" opacity="0.55" />
            <path
              d="M18 7a7.5 7.5 0 0 0-4.6 13.4c.9.7 1.4 1.6 1.4 2.6V24h6.4v-1c0-1 .5-1.9 1.4-2.6A7.5 7.5 0 0 0 18 7Z"
              fill="#facc15"
              stroke="#854d0e"
              stroke-width="1.5"
            />
            <path
              d="M15 26.5h6M15.8 29h4.4"
              stroke="#854d0e"
              stroke-width="1.6"
              stroke-linecap="round"
            />
          </svg>
        </button>
      {/if}
    {/each}
  </div>

  <div
    class="chrome-fade @container pointer-events-none absolute bottom-3 left-0 flex justify-center px-2 lg:px-16"
    style:right="{grown}px"
    class:chrome-off={view.controlsHidden}
    inert={view.controlsHidden}
  >
    <CanvasToolbar />
  </div>

  <button
    type="button"
    class="absolute top-3 right-3 grid size-10 cursor-pointer place-items-center rounded-full border border-rule bg-panel/95 text-ink-soft shadow-sm hover:bg-accent-soft hover:text-accent focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-flag aria-pressed:bg-accent aria-pressed:text-white"
    aria-label={view.controlsHidden ? "Show controls" : "Hide controls"}
    aria-pressed={view.controlsHidden}
    title={view.controlsHidden
      ? "Show controls (Esc)"
      : "Hide controls: show only the drawing"}
    onclick={() => setControlsHidden(!view.controlsHidden)}
  >
    <svg
      viewBox="0 0 24 24"
      class="size-5"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {#if view.controlsHidden}
        <path
          d="M10.6 5.1A9.8 9.8 0 0 1 12 5c6 0 9.5 7 9.5 7a16 16 0 0 1-2.4 3.3M6.6 6.6A16 16 0 0 0 2.5 12s3.5 7 9.5 7a9.6 9.6 0 0 0 5.4-1.6"
        />
        <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
        <path d="M3 3l18 18" />
      {:else}
        <path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7Z" />
        <circle cx="12" cy="12" r="3" />
      {/if}
    </svg>
  </button>
</div>

<svelte:window
  onkeydown={(e) => {
    // Escape brings the controls back, unless it's closing a dialog.
    if (
      e.key === "Escape" &&
      view.controlsHidden &&
      !document.querySelector("dialog[open]")
    )
      setControlsHidden(false);
  }}
/>
