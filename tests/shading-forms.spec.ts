import { expect, test } from "@playwright/test";
import {
  dot,
  lightPosition,
  normalize,
  type Vec3,
} from "../src/lib/domain/light";
import { LIGHT_PRESET_VALUES } from "../src/lib/domain/settings";
import { castShadowPoint, zoneReport } from "../src/lib/domain/zones";
import { frameView, projectInView } from "../src/lib/ui/framing";
import { layoutPanels } from "../src/lib/ui/layout";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  // The bulb appears once the page is live and the drawing is ready.
  await expect(page.getByRole("button", { name: /^Light:/ })).toBeVisible();
});

test("opens on a sphere with Hatching and the Light top-left", async ({
  page,
}) => {
  await expect(page.getByRole("radio", { name: "Sphere" })).toBeChecked();
  await expect(
    page.getByRole("radio", { name: "Hatching", exact: true }),
  ).toBeChecked();
  await expect(page.getByRole("radio", { name: "Follow form" })).toBeChecked();
  await expect(page.getByRole("button", { name: "Top-left" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("remembers the last settings", async ({ page }) => {
  await page.getByRole("radio", { name: "Cone" }).check();
  await page.getByText("Stippling", { exact: true }).click();
  await page.reload();
  await expect(page.getByRole("radio", { name: "Cone" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Stippling" })).toBeChecked();
});

test("Light labels name the zones on the drawing", async ({ page }) => {
  await page.getByRole("checkbox", { name: "Light labels" }).check();
  const labels = page.getByRole("list", { name: "Light labels" });
  await expect(labels).toContainText("Highlight");
  await expect(labels).toContainText("Core shadow");
  await expect(labels).toContainText("Cast shadow");
});

test("the bulb moves the Light with the arrow keys", async ({ page }) => {
  await page.getByRole("button", { name: "Side" }).click();
  const bulb = page.getByRole("button", { name: /^Light:/ });
  await bulb.focus();
  await page.keyboard.press("ArrowUp");
  await expect(bulb).toHaveAccessibleName(/height 25°/);
});

test("the Form picker and the drawing toggles sit on the canvas toolbar", async ({
  page,
}) => {
  const toolbar = page.getByRole("toolbar", { name: "Drawing tools" });
  const panel = page.getByRole("complementary", { name: "Drawing settings" });
  for (const name of ["Sphere", "Cube", "Cylinder", "Cone"]) {
    await expect(toolbar.getByRole("radio", { name })).toBeVisible();
    await expect(panel.getByRole("radio", { name })).toHaveCount(0);
  }
  for (const name of ["Rotate view", "Light labels", "Compare view"]) {
    await expect(toolbar.getByRole("checkbox", { name })).toBeAttached();
    await expect(panel.getByRole("checkbox", { name })).toHaveCount(0);
  }
  // Rotate view turns the drawing into something to grab.
  const canvas = page.locator("canvas");
  await expect(canvas).not.toHaveClass(/cursor-grab/);
  await toolbar.getByRole("checkbox", { name: "Rotate view" }).check();
  await expect(
    toolbar.getByRole("checkbox", { name: "Rotate view" }),
  ).toBeChecked();
  await expect(canvas).toHaveClass(/cursor-grab/);
  // Compare view has no Light labels.
  await toolbar.getByRole("checkbox", { name: "Compare view" }).check();
  await expect(
    toolbar.getByRole("checkbox", { name: "Light labels" }),
  ).toBeDisabled();
});

test("Hide controls leaves only the drawing, and Escape brings them back", async ({
  page,
}) => {
  await page.getByRole("checkbox", { name: "Light labels" }).check();
  const labels = page.getByRole("list", { name: "Light labels" });
  await expect(labels).toBeVisible();
  const canvas = page.locator("canvas");
  const before = (await canvas.boundingBox())!;
  const panel = page.getByRole("complementary", { name: "Drawing settings" });
  const toolbar = page.getByRole("toolbar", { name: "Drawing tools" });
  const bulb = page.getByRole("button", { name: /^Light:/ });
  const hide = page.getByRole("button", { name: "Hide controls" });
  await expect(hide).toHaveAttribute("aria-pressed", "false");

  const hiddenState = async () => {
    await expect(panel).toBeHidden();
    await expect(toolbar).toBeHidden();
    await expect(bulb).toHaveCount(0);
    await expect(labels).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Help" })).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Shading Forms" }),
    ).toBeVisible();
    const show = page.getByRole("button", { name: "Show controls" });
    await expect(show).toHaveAttribute("aria-pressed", "true");
    // The drawing grows into the space the side panel left.
    const after = (await canvas.boundingBox())!;
    expect(after.width).toBeGreaterThan(before.width + 200);
    return show;
  };
  const shownState = async () => {
    await expect(panel).toBeVisible();
    await expect(toolbar).toBeVisible();
    await expect(bulb).toBeVisible();
    // Light labels come back on, as they were.
    await expect(labels).toBeVisible();
    await expect(
      page.getByRole("checkbox", { name: "Light labels" }),
    ).toBeChecked();
    await expect(hide).toHaveAttribute("aria-pressed", "false");
  };

  // The button toggles both ways.
  await hide.click();
  const show = await hiddenState();
  await show.click();
  await shownState();

  // Escape brings the controls back too.
  await hide.click();
  await hiddenState();
  await page.keyboard.press("Escape");
  await shownState();

  // It isn't remembered: a reload starts with the controls showing.
  await hide.click();
  await hiddenState();
  await page.reload();
  await expect(panel).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Hide controls" }),
  ).toBeVisible();
});

test("Hide controls keeps the drawing's size and slides it to the middle", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const canvas = page.locator("canvas");
  const bulb = page.getByRole("button", { name: /^Light:/ });
  const toolbar = page.getByRole("toolbar", { name: "Drawing tools" });
  const hideButton = page.getByRole("button", {
    name: /^(Hide|Show) controls$/,
  });

  /**
   * The box around the drawing's dark pixels (the form and its Cast
   * shadow), in CSS pixels on the canvas, below where the Value scale sits.
   * The bulb, toolbar and buttons are painted over as paper.
   */
  const drawingBox = async () => {
    await page.waitForTimeout(600);
    const png = await canvas.screenshot({
      mask: [
        bulb,
        toolbar,
        hideButton,
        page.getByRole("button", { name: "Help" }),
      ],
      maskColor: "#f4f1ea",
    });
    return page.evaluate(async (data) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      const xs: number[] = [];
      const ys: number[] = [];
      for (let y = 110; y < c.height; y++)
        for (let x = 0; x < c.width; x++) {
          const i = (y * c.width + x) * 4;
          if (0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2] < 150) {
            xs.push(x);
            ys.push(y);
          }
        }
      xs.sort((a, b) => a - b);
      ys.sort((a, b) => a - b);
      // Ignore a stray speck or two of paper grain.
      const at = (a: number[], q: number) => a[Math.floor(q * (a.length - 1))];
      const box = {
        x0: at(xs, 0.001),
        x1: at(xs, 0.999),
        y0: at(ys, 0.001),
        y1: at(ys, 0.999),
      };
      return {
        width: box.x1 - box.x0,
        height: box.y1 - box.y0,
        cx: (box.x0 + box.x1) / 2,
        cy: (box.y0 + box.y1) / 2,
        canvas: { width: c.width, height: c.height },
      };
    }, png.toString("base64"));
  };

  const check = async () => {
    const before = await drawingBox();
    await page.getByRole("button", { name: "Hide controls" }).click();
    const after = await drawingBox();
    // The same size on screen: the camera and its zoom are kept.
    expect(Math.abs(after.width / before.width - 1)).toBeLessThan(0.02);
    expect(Math.abs(after.height / before.height - 1)).toBeLessThan(0.02);
    // In the middle of the bigger canvas.
    expect(after.canvas.width).toBeGreaterThan(before.canvas.width + 200);
    expect(Math.abs(after.cx - after.canvas.width / 2)).toBeLessThan(
      after.canvas.width * 0.02,
    );
    expect(Math.abs(after.cy - after.canvas.height / 2)).toBeLessThan(
      after.canvas.height * 0.03,
    );
    // Showing the controls puts it back exactly where it was.
    await page.getByRole("button", { name: "Show controls" }).click();
    const back = await drawingBox();
    expect(Math.abs(back.cx - before.cx)).toBeLessThan(2);
    expect(Math.abs(back.cy - before.cy)).toBeLessThan(2);
    expect(Math.abs(back.width - before.width)).toBeLessThan(2);
  };

  await check();

  // With the view turned first, the turned view is what's kept.
  await toolbar.getByRole("checkbox", { name: "Rotate view" }).check();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 160, box.y + box.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await page.mouse.move(box.x + 5, box.y + box.height / 2);
  await check();
});

test("a Light path shows exactly while a Light slider is in use", async ({
  page,
}) => {
  // A Light low enough to sit inside the drawing.
  await page.evaluate(
    (s) => localStorage.setItem("shading-forms:settings:v1", s),
    JSON.stringify({
      light: { around: 36, height: 30, distance: 6, brightness: 80 },
    }),
  );
  await page.reload();
  await expect(page.getByRole("button", { name: /^Light:/ })).toBeVisible();
  // Pixels of the Light path's light blue on the canvas.
  const pathPixels = async () => {
    await page.waitForTimeout(150);
    const png = await page.locator("canvas").screenshot();
    return page.evaluate(async (data) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < px.length; i += 4)
        // Sky blue: much bluer than red, which paper and ink never are.
        if (px[i + 2] - px[i] > 70 && px[i + 2] > 215) n++;
      return n;
    }, png.toString("base64"));
  };
  // A few stray pixels of paper grain can match; a thin path is still
  // hundreds.
  const NONE = 20;
  const PATH = 120;
  expect(await pathPixels()).toBeLessThan(NONE);

  const slider = (name: string) =>
    page.getByRole("slider", { name: new RegExp(`^${name}`) });
  for (const name of ["Around", "Height", "Distance"]) {
    await slider(name).hover();
    expect(await pathPixels(), `${name}: shown on hover`).toBeGreaterThan(PATH);
    await page.mouse.move(5, 5);
    expect(
      await pathPixels(),
      `${name}: gone when the mouse leaves`,
    ).toBeLessThan(NONE);
  }
  // Brightness has no path.
  await slider("Brightness").hover();
  expect(await pathPixels()).toBeLessThan(NONE);
  await page.mouse.move(5, 5);

  // From the keyboard, too.
  await slider("Distance").focus();
  await page.keyboard.press("ArrowRight");
  expect(await pathPixels(), "shown with keyboard focus").toBeGreaterThan(PATH);
  await slider("Distance").blur();
  expect(await pathPixels(), "gone when focus leaves").toBeLessThan(NONE);

  // And while the bulb itself is dragged.
  const bulb = page.getByRole("button", { name: /^Light:/ });
  const b = (await bulb.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 30, b.y + b.height / 2 + 10, {
    steps: 4,
  });
  expect(await pathPixels(), "shown while the bulb is dragged").toBeGreaterThan(
    PATH,
  );
  await page.mouse.up();
  await page.mouse.move(5, 5);
  expect(await pathPixels(), "gone when the drag ends").toBeLessThan(NONE);
});

test("the side panel fits a Chromebook screen without scrolling", async ({
  page,
}) => {
  for (const size of [
    { width: 1366, height: 768 },
    { width: 1280, height: 720 },
  ]) {
    await page.setViewportSize(size);
    // Stippling shows the Stroke direction hint, the panel's tallest state.
    await page.getByText("Stippling", { exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Drawing settings" });
    const { scroll, client } = await panel.evaluate((a) => ({
      scroll: a.scrollHeight,
      client: a.clientHeight,
    }));
    expect(scroll, `${size.width}×${size.height}`).toBeLessThanOrEqual(client);
    await expect(
      page.getByRole("slider", { name: /^Brightness/ }),
    ).toBeInViewport({
      ratio: 1,
    });
  }
});

test("help opens and closes on Escape", async ({ page }) => {
  await page.getByRole("button", { name: "Help" }).click();
  await expect(
    page.getByRole("dialog", { name: "Need a hand?" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

// Where every Light label's tag and anchor dot are, by zone.
async function labelPositions(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const out: Record<string, number[]> = {};
    for (const li of document.querySelectorAll<HTMLElement>(
      'ul[aria-label="Light labels"] li',
    )) {
      const dot = document.querySelector(
        `g[data-zone="${li.dataset.zone}"] circle`,
      )!;
      out[li.dataset.zone!] = [
        parseFloat(li.style.left),
        parseFloat(li.style.top),
        Number(dot.getAttribute("cx")),
        Number(dot.getAttribute("cy")),
        Number(li.style.opacity),
      ];
    }
    return out;
  });
}

async function settledLabels(page: import("@playwright/test").Page) {
  let last = "";
  await expect
    .poll(async () => {
      const now = JSON.stringify(await labelPositions(page));
      const same = now === last;
      last = now;
      return same && now !== "{}";
    })
    .toBe(true);
  return JSON.parse(last) as Record<string, number[]>;
}

test("Light labels stay put while nothing changes", async ({ page }) => {
  await page.getByRole("checkbox", { name: "Light labels" }).check();
  const first = await settledLabels(page);
  for (let frame = 0; frame < 10; frame++) {
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => done(null))),
    );
    expect(await labelPositions(page)).toEqual(first);
  }
});

test("Light labels ride smoothly with the form as the view turns", async ({
  page,
}) => {
  await page.getByRole("checkbox", { name: "Light labels" }).check();
  await page.getByLabel("Rotate view").check();
  let last = await settledLabels(page);
  const canvas = page.locator("canvas");
  const box = (await canvas.boundingBox())!;
  const y = box.y + box.height * 0.85;
  await page.mouse.move(box.x + 100, y);
  await page.mouse.down();
  for (let step = 1; step <= 40; step++) {
    await page.mouse.move(box.x + 100 + step * 3, y);
    const now = await labelPositions(page);
    for (const [zone, [, , ax, ay, opacity]] of Object.entries(now)) {
      const before = last[zone];
      if (!before || opacity < 0.05) continue;
      // An anchor stays fixed on the form, so a small turn moves it a little.
      expect(Math.hypot(ax - before[2], ay - before[3]), zone).toBeLessThan(12);
    }
    last = now;
  }
  await page.mouse.up();
});

// The main direction strokes run on screen inside a box, in degrees (0 is
// level, 45 runs up to the right, -45 down to the right), read from the
// pixels with a structure tensor.
async function strokeAngle(
  page: import("@playwright/test").Page,
  box: { x: number; y: number; width: number; height: number },
) {
  const png = await page.screenshot({ clip: box });
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const {
      data: px,
      width,
      height,
    } = ctx.getImageData(0, 0, img.width, img.height);
    const lum = (x: number, y: number) => px[(y * width + x) * 4];
    let xx = 0;
    let yy = 0;
    let xy = 0;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const gx = lum(x + 1, y) - lum(x - 1, y);
        // Screen y runs down; flip it so angles read the usual way.
        const gy = lum(x, y - 1) - lum(x, y + 1);
        xx += gx * gx;
        yy += gy * gy;
        xy += gx * gy;
      }
    }
    // The gradient's main direction is square to the strokes.
    const across = 0.5 * Math.atan2(2 * xy, xx - yy);
    let deg = ((across + Math.PI / 2) * 180) / Math.PI;
    while (deg > 90) deg -= 180;
    while (deg <= -90) deg += 180;
    return deg;
  }, png.toString("base64"));
}

test("Hatching keeps its direction on screen as the view turns 90°", async ({
  page,
}) => {
  // Two screenshots read back pixel by pixel; slow on software WebGL.
  test.setTimeout(90_000);
  // A dim Light, so the whole sphere is hatched.
  await page.evaluate(() =>
    localStorage.setItem(
      "shading-forms:settings:v1",
      JSON.stringify({
        form: "sphere",
        technique: "hatching",
        rotate: true,
        light: { around: 180, height: 10, distance: 6, brightness: 10 },
      }),
    ),
  );
  await page.reload();
  await expect(page.getByRole("button", { name: /^Light:/ })).toBeVisible();
  const canvas = (await page.locator("canvas").boundingBox())!;
  // The middle of the sphere, which an Around turn of the view leaves in
  // place on screen.
  const centre = project([0, 1, 0], canvas);
  const half = Math.round(pixelsPerUnit(canvas) * 0.55);
  const middle = {
    x: canvas.x + centre.x - half,
    y: canvas.y + centre.y - half,
    width: 2 * half,
    height: 2 * half,
  };
  await page.waitForTimeout(500);
  const before = await strokeAngle(page, middle);
  const bulb = page.getByRole("button", { name: /^Light:/ });
  const bulbBefore = await bulb.boundingBox();

  // OrbitControls turns 360° for a drag the canvas's height long.
  const y = canvas.y + canvas.height * 0.9;
  await page.mouse.move(canvas.x + 50, y);
  await page.mouse.down();
  await page.mouse.move(canvas.x + 50 + canvas.height / 4, y, { steps: 20 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const after = await strokeAngle(page, middle);
  // The view really turned: the Light, fixed in the room, moved on screen.
  const bulbAfter = await bulb.boundingBox().catch(() => null);
  const moved =
    bulbBefore && bulbAfter
      ? Math.hypot(bulbAfter.x - bulbBefore.x, bulbAfter.y - bulbBefore.y)
      : Infinity;
  expect(moved).toBeGreaterThan(40);

  // The first family runs down to the right, about -45°, both times.
  expect(before).toBeGreaterThan(-70);
  expect(before).toBeLessThan(-20);
  expect(Math.abs(after - before)).toBeLessThan(15);
});

test("every Light label stays wholly on the canvas", async ({ page }) => {
  test.setTimeout(240_000);
  const offCanvas: string[] = [];
  for (const size of [
    { width: 1280, height: 800 },
    { width: 900, height: 640 },
  ]) {
    await page.setViewportSize(size);
    await page.getByRole("checkbox", { name: "Light labels" }).check();
    for (const form of ["Sphere", "Cube", "Cylinder", "Cone"]) {
      await page.getByRole("radio", { name: form }).check();
      for (const height of [10, 45, 80]) {
        await page
          .getByRole("slider", { name: /^Height/ })
          .fill(String(height));
        for (let around = 0; around < 360; around += 90) {
          await page
            .getByRole("slider", { name: /^Around/ })
            .fill(String(around));
          await settledLabels(page);
          const canvas = (await page.locator("canvas").boundingBox())!;
          for (const li of await page
            .getByRole("list", { name: "Light labels" })
            .getByRole("listitem")
            .all()) {
            const b = await li.boundingBox();
            if (!b) continue;
            const inside =
              b.x >= canvas.x - 0.5 &&
              b.y >= canvas.y - 0.5 &&
              b.x + b.width <= canvas.x + canvas.width + 0.5 &&
              b.y + b.height <= canvas.y + canvas.height + 0.5;
            if (!inside) {
              offCanvas.push(
                `${size.width}px ${form} around ${around} height ${height}: ${await li.textContent()}`,
              );
            }
          }
        }
      }
    }
  }
  expect(offCanvas).toEqual([]);
});

// The fixed view's camera for a canvas this size, as $lib/render/stage
// places it: framed by $lib/ui/framing so the Light's whole dome fits.
function fixedView(canvas: { width: number; height: number }, distance = 6) {
  const view = layoutPanels(canvas.width, canvas.height, false, "hatching")[0]
    .view;
  return { view, ...frameView(view, distance) };
}

// Where a point in the scene lands on the canvas, in CSS pixels, for the
// fixed view.
function project(
  p: Vec3,
  canvas: { width: number; height: number },
  distance = 6,
): { x: number; y: number } {
  const { view, ...framing } = fixedView(canvas, distance);
  const at = projectInView(p, view, framing);
  return { x: view.x + at.x, y: view.y + at.y };
}

// CSS pixels per world unit at the form, in the fixed view.
function pixelsPerUnit(canvas: { width: number; height: number }): number {
  const a = project([0, 0, 0], canvas);
  const b = project([0, 2, 0], canvas);
  return Math.hypot(b.x - a.x, b.y - a.y) / 2;
}

// Mean darkness of a square of the drawing centred on a point in the scene,
// 0 (paper white) to 255 (black).
async function spotDarkness(
  page: import("@playwright/test").Page,
  box: { x: number; y: number; width: number; height: number },
  p: Vec3,
  size = 24,
): Promise<number> {
  const at = project(p, box);
  const png = await page.screenshot({
    clip: {
      x: box.x + at.x - size / 2,
      y: box.y + at.y - size / 2,
      width: size,
      height: size,
    },
  });
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, c.width, c.height).data;
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += 255 - px[i];
    return sum / (px.length / 4);
  }, png.toString("base64"));
}

// Can the viewer, at the fixed view from `eye`, see this spot on the ground
// past the sphere (radius 1, centred at height 1)?
function seenPastSphere(p: Vec3, eye: Vec3, clearance = 1.02): boolean {
  const d = normalize([eye[0] - p[0], eye[1] - p[1], eye[2] - p[2]]);
  const c: Vec3 = [-p[0], 1 - p[1], -p[2]];
  const along = dot(c, d);
  return (
    Math.hypot(c[0] - d[0] * along, c[1] - d[1] * along, c[2] - d[2] * along) >
    clearance
  );
}

test("the Occlusion shadow is the darkest mark in every technique", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const light = LIGHT_PRESET_VALUES["top-left"];
  const report = zoneReport("sphere", light);
  const core = report.labels.find((l) => l.zone === "core-shadow")!.point;
  const canvasBox = (await page.locator("canvas").boundingBox())!;
  const eye = fixedView(canvasBox).position;
  // The first spot the viewer can see along a direction on the ground,
  // at least `from` out from where the sphere touches down.
  const firstSeen = (dir: Vec3, from: number, past = 0.04): Vec3 => {
    for (let r = from; r < 4; r += 0.02) {
      const p: Vec3 = [dir[0] * r, 0.01, dir[2] * r];
      if (seenPastSphere(p, eye))
        return [dir[0] * (r + past), 0.01, dir[2] * (r + past)];
    }
    throw new Error("no spot in view");
  };
  const toEye = normalize([eye[0], 0, eye[2]]);
  const anchor = castShadowPoint("sphere", light).point!;
  const toCast = normalize([anchor[0], 0, anchor[2]]);
  // The Occlusion shadow: the ground right in front of where the sphere
  // sits, toward its shadow side.
  const occlusion = firstSeen(
    normalize([toEye[0] + toCast[0], 0, toEye[2] + toCast[2]]),
    0.05,
    // Far enough out that the sample stays clear of the sphere's edge.
    0.12,
  );
  // The Cast shadow by the form, just past the Occlusion shadow's reach
  // (0.7 from the sphere's surface).
  // Measured along the shadow's own axis, straight away from the Light, so
  // the spot sits in the middle of the shadow, not near its edge.
  const lp = lightPosition(light);
  const away = normalize([-lp[0], 0, -lp[2]]);
  // Strokes and dots are scattered at random, so each darkness is the mean
  // of three spots in the same zone: the Cast shadow at the same distance
  // from the sphere either side of its axis, the Core shadow turned about
  // the Light's direction (which keeps it at the same angle to the Light).
  const turnFlat = (d: Vec3, deg: number): Vec3 => {
    const a = (deg * Math.PI) / 180;
    return [
      d[0] * Math.cos(a) - d[2] * Math.sin(a),
      0,
      d[0] * Math.sin(a) + d[2] * Math.cos(a),
    ];
  };
  const reach = Math.sqrt(1.7 * 1.7 - 1);
  const cast = [0, -12, 12].map((deg) => firstSeen(turnFlat(away, deg), reach));
  const toLight = normalize([lp[0], lp[1] - 1, lp[2]]);
  const turnAboutLight = (p: Vec3, deg: number): Vec3 => {
    // Rodrigues' rotation of p about the line through the sphere's centre
    // toward the Light.
    const a = (deg * Math.PI) / 180;
    const v: Vec3 = [p[0], p[1] - 1, p[2]];
    const k = toLight;
    const kv = dot(k, v);
    const cross: Vec3 = [
      k[1] * v[2] - k[2] * v[1],
      k[2] * v[0] - k[0] * v[2],
      k[0] * v[1] - k[1] * v[0],
    ];
    const r = (i: number) =>
      v[i] * Math.cos(a) +
      cross[i] * Math.sin(a) +
      k[i] * kv * (1 - Math.cos(a));
    return [r(0), r(1) + 1, r(2)];
  };
  const cores = [0, -10, 10].map((deg) => turnAboutLight(core, deg));

  const darkness: Record<string, Record<string, number>> = {};
  for (const technique of [
    "hatching",
    "cross-hatching",
    "stippling",
    "blending",
  ]) {
    await page.evaluate(
      (s) => localStorage.setItem("shading-forms:settings:v1", s),
      JSON.stringify({ form: "sphere", technique, light }),
    );
    await page.reload();
    await expect(page.getByRole("button", { name: /^Light:/ })).toBeVisible();
    await page.waitForTimeout(500);
    const box = (await page.locator("canvas").boundingBox())!;
    const spots = { occlusion: [occlusion], cast, core: cores };
    // The same patch of the scene the 24 px boxes covered when the form was
    // drawn at 112 px to the unit.
    const size = Math.round((24 * pixelsPerUnit(box)) / 112);
    const result: Record<string, number> = {};
    for (const [name, points] of Object.entries(spots)) {
      let sum = 0;
      for (const p of points) sum += await spotDarkness(page, box, p, size);
      result[name] = sum / points.length;
    }
    darkness[technique] = result;
  }
  for (const [technique, d] of Object.entries(darkness)) {
    expect(
      d.occlusion,
      `${technique}: Occlusion darker than Cast`,
    ).toBeGreaterThan(d.cast);
    expect(
      d.occlusion,
      `${technique}: Occlusion darker than Core`,
    ).toBeGreaterThan(d.core);
    expect(d.cast, `${technique}: Cast darker than Core`).toBeGreaterThan(
      d.core,
    );
  }
});

test("the Occlusion and Cast shadows read as one shadow, with no lighter seam", async ({
  page,
}) => {
  test.setTimeout(150_000);
  // The teacher's view: the Light low enough that the Cast shadow stretches
  // well out to the side.
  const light = { around: 36, height: 39, distance: 6, brightness: 80 };
  const anchor = castShadowPoint("sphere", light).point!;
  const toCast = normalize([anchor[0], 0, anchor[2]]);
  const canvasBox = (await page.locator("canvas").boundingBox())!;
  const eye = fixedView(canvasBox).position;
  const toEye = normalize([eye[0], 0, eye[2]]);
  // A line on the ground from where the sphere touches down, out through
  // the Cast shadow: the direction closest to the shadow's own whose start,
  // right by the contact, the viewer can see clear of the sphere's edge.
  const line: Vec3[] = [];
  for (let k = 0; k <= 1.0001 && line.length === 0; k += 0.05) {
    const dir = normalize([
      toCast[0] * (1 - k) + toEye[0] * k,
      0,
      toCast[2] * (1 - k) + toEye[2] * k,
    ]);
    const at = (r: number): Vec3 => [dir[0] * r, 0.01, dir[2] * r];
    let start = 0.3;
    while (start < 0.8 && !seenPastSphere(at(start), eye, 1.15)) start += 0.02;
    if (start >= 0.8) continue;
    for (let r = start; r <= start + 2.2; r += 0.15) line.push(at(r));
  }
  expect(line.length).toBeGreaterThan(8);

  const seams: string[] = [];
  for (const technique of [
    "hatching",
    "cross-hatching",
    "stippling",
    "blending",
  ]) {
    await page.evaluate(
      (s) => localStorage.setItem("shading-forms:settings:v1", s),
      JSON.stringify({ form: "sphere", technique, light }),
    );
    await page.reload();
    await expect(page.getByRole("button", { name: /^Light:/ })).toBeVisible();
    await page.waitForTimeout(500);
    const box = (await page.locator("canvas").boundingBox())!;
    const darkness: number[] = [];
    // The patch a 28 px box covered with the form at 98 px to the unit.
    const size = Math.round((28 * pixelsPerUnit(box)) / 98);
    for (const p of line) darkness.push(await spotDarkness(page, box, p, size));
    // Darkest at the contact, never lighter and then darker again further
    // out. Strokes and dots leave some gaps, so allow for that much noise.
    let lightest = darkness[0];
    darkness.forEach((d, i) => {
      if (d > lightest + 12)
        seams.push(
          `${technique}: darker again at step ${i} (${d.toFixed(0)} after ${lightest.toFixed(0)})`,
        );
      lightest = Math.min(lightest, d);
    });
    expect(
      darkness[0],
      `${technique}: darkest at the contact`,
    ).toBeGreaterThanOrEqual(Math.max(...darkness) - 12);
  }
  expect(seams).toEqual([]);
});
