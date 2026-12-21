import { describe, expect, it } from "vitest";
import { LIGHT_PRESET_VALUES } from "../domain/settings";
import { formAndShadow, frameView, projectInView } from "./framing";
import { layoutPanels } from "./layout";
import { boxAround, centreView, easeOut, lerpRect } from "./hideControls";

describe("Hide controls", () => {
  // A 1366×768 Chromebook: the canvas with the side panel, then without.
  const shown = layoutPanels(1014, 723, false, "hatching")[0];
  const hidden = layoutPanels(1366, 723, false, "hatching", true)[0];
  const light = LIGHT_PRESET_VALUES["top-left"];
  const framing = frameView(shown.view, light.distance);
  const points = formAndShadow("sphere", light).map((p) =>
    projectInView(p, shown.view, framing),
  );
  const box = boxAround(points);
  const moved = centreView(shown.view, box, hidden.view);

  it("keeps the view's size, so the form keeps its size on screen", () => {
    expect(moved.width).toBe(shown.view.width);
    expect(moved.height).toBe(shown.view.height);
    // Same size, so the same framing: the Sphere is just as tall.
    const tall = (v: { width: number; height: number }) => {
      const f = frameView(v, light.distance);
      return (
        projectInView([0, 0, 0], v, f).y - projectInView([0, 2, 0], v, f).y
      );
    };
    expect(tall(moved)).toBeCloseTo(tall(shown.view), 6);
  });

  it("puts the form and its Cast shadow in the middle of the canvas", () => {
    const x = moved.x + (box.x0 + box.x1) / 2;
    const y = moved.y + (box.y0 + box.y1) / 2;
    expect(x).toBeCloseTo(1366 / 2, 6);
    expect(y).toBeCloseTo(723 / 2, 6);
    // And all of it stays on the canvas.
    for (const p of points) {
      expect(moved.x + p.x).toBeGreaterThanOrEqual(0);
      expect(moved.x + p.x).toBeLessThanOrEqual(1366);
      expect(moved.y + p.y).toBeGreaterThanOrEqual(0);
      expect(moved.y + p.y).toBeLessThanOrEqual(723);
    }
  });

  it("slides there with an ease-out, ending exactly in place", () => {
    expect(easeOut(0)).toBe(0);
    expect(easeOut(1)).toBe(1);
    expect(easeOut(2)).toBe(1);
    // Most of the way there in the first half.
    expect(easeOut(0.5)).toBeGreaterThan(0.8);
    expect(lerpRect(shown.view, moved, 0)).toEqual(shown.view);
    expect(lerpRect(shown.view, moved, 1)).toEqual(moved);
  });
});
