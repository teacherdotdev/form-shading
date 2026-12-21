// Hide controls keeps the view the student set up: the camera stays exactly
// where it was and each view keeps its size, so the form keeps its size on
// screen. The canvas grows into the space the controls left, so the view is
// slid across until the drawing (the form and its Cast shadow) sits in the
// middle of it. Showing the controls slides it back.

import type { Rect } from "../render/stage";

/** How long the drawing takes to slide to (or from) the middle. */
export const PAN_MS = 280;
/** How long the controls take to fade out (or back in). */
export const FADE_MS = 200;

/** Fast at first, settling gently at the end. */
export const easeOut = (t: number) =>
  1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

/** A box on screen, in CSS pixels from a view's top-left. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The box around some points. */
export function boxAround(points: { x: number; y: number }[]): Box {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of points) {
    box.x0 = Math.min(box.x0, p.x);
    box.y0 = Math.min(box.y0, p.y);
    box.x1 = Math.max(box.x1, p.x);
    box.y1 = Math.max(box.y1, p.y);
  }
  return box;
}

/**
 * A view of this size, placed so that `box` (where the drawing sits within
 * the view) lands in the middle of `room`.
 */
export function centreView(
  size: { width: number; height: number },
  box: Box,
  room: Rect,
): Rect {
  return {
    x: room.x + room.width / 2 - (box.x0 + box.x1) / 2,
    y: room.y + room.height / 2 - (box.y0 + box.y1) / 2,
    width: size.width,
    height: size.height,
  };
}

/** Part way from one rect to another. */
export function lerpRect(a: Rect, b: Rect, k: number): Rect {
  const mix = (p: number, q: number) => p + (q - p) * k;
  return {
    x: mix(a.x, b.x),
    y: mix(a.y, b.y),
    width: mix(a.width, b.width),
    height: mix(a.height, b.height),
  };
}
