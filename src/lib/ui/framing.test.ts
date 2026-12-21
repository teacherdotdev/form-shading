import { describe, expect, it } from "vitest";
import { lightPosition, type Vec3 } from "../domain/light";
import { FORMS, LIGHT_LIMITS, LIGHT_PRESET_VALUES } from "../domain/settings";
import { layoutPanels } from "./layout";
import {
  FRAME_DISTANCE,
  frameView,
  PATH_OVERSHOOT,
  projectInView,
  formAndShadow,
} from "./framing";

// Canvas sizes: a Chromebook (1366×768 and 1280×720 screens, less the side
// panel and header), a projector, a phone, and Compare view's cells.
const CANVASES = [
  { width: 1014, height: 722, compare: false },
  { width: 928, height: 674, compare: false },
  { width: 1568, height: 1034, compare: false },
  { width: 390, height: 523, compare: false },
  { width: 1014, height: 722, compare: true },
  { width: 1568, height: 1034, compare: true },
];

/** Every point of every Light path, for a Light this far away. */
function pathPoints(distance: number): Vec3[] {
  const points: Vec3[] = [];
  for (let height = 0; height <= 90; height += 5)
    for (let around = 0; around < 360; around += 5) {
      const light = { around, height, distance, brightness: 80 };
      const p = lightPosition(light);
      points.push(p);
      // The Distance path runs on past the bulb.
      const k = (distance + PATH_OVERSHOOT) / distance;
      points.push([p[0] * k, p[1] * k, p[2] * k]);
    }
  return points;
}

describe("the framing", () => {
  for (const c of CANVASES) {
    const views = layoutPanels(c.width, c.height, c.compare, "hatching").map(
      (p) => p.view,
    );
    const view = views[0];
    const label = `${c.width}×${c.height}${c.compare ? " Compare" : ""}`;
    it(`keeps every Light path inside the view at ${label}`, () => {
      for (const distance of [
        LIGHT_LIMITS.distance.min,
        LIGHT_PRESET_VALUES["top-left"].distance,
        9,
        LIGHT_LIMITS.distance.max,
      ]) {
        const f = frameView(view, distance);
        for (const p of pathPoints(distance)) {
          const at = projectInView(p, view, f);
          expect(at.x).toBeGreaterThanOrEqual(0);
          expect(at.x).toBeLessThanOrEqual(view.width);
          expect(at.y).toBeGreaterThanOrEqual(0);
          expect(at.y).toBeLessThanOrEqual(view.height);
        }
      }
    });

    it(`keeps the form centred side to side at ${label}`, () => {
      const f = frameView(view, 6);
      const base = projectInView([0, 0, 0], view, f);
      const top = projectInView([0, 2, 0], view, f);
      expect(base.x).toBeCloseTo(view.width / 2, 0);
      expect(top.x).toBeCloseTo(view.width / 2, 0);
    });
  }

  it("stays put as the Light comes nearer than the presets", () => {
    const view = { width: 1014, height: 564 };
    expect(frameView(view, 3)).toEqual(frameView(view, FRAME_DISTANCE));
  });

  it("zooms out with a farther Light", () => {
    const view = { width: 1014, height: 564 };
    const near = frameView(view, 6);
    const far = frameView(view, 12);
    const size = (f: typeof near) =>
      projectInView([0, 0, 0], view, f).y - projectInView([0, 2, 0], view, f).y;
    expect(size(far)).toBeLessThan(size(near) * 0.7);
  });
});

describe("the drawing kept in view with the controls hidden", () => {
  // Hide controls keeps the framing, so the form and its Cast shadow must
  // already fit inside the view, to fit the bigger canvas once centred.
  const view = { width: 1014, height: 564 };
  for (const form of FORMS)
    for (const [name, light] of Object.entries(LIGHT_PRESET_VALUES))
      it(`fits the ${form} and its Cast shadow in the view (${name})`, () => {
        const f = frameView(view, light.distance);
        for (const p of formAndShadow(form, light)) {
          const at = projectInView(p, view, f);
          expect(at.x).toBeGreaterThanOrEqual(0);
          expect(at.x).toBeLessThanOrEqual(view.width);
          expect(at.y).toBeGreaterThanOrEqual(0);
          expect(at.y).toBeLessThanOrEqual(view.height);
        }
      });

  it("keeps a low Light's long shadow in view", () => {
    const light = { around: 90, height: 0, distance: 12, brightness: 80 };
    const f = frameView(view, light.distance);
    for (const p of formAndShadow("cylinder", light)) {
      const at = projectInView(p, view, f);
      expect(at.x).toBeGreaterThanOrEqual(0);
      expect(at.x).toBeLessThanOrEqual(view.width);
    }
  });
});
