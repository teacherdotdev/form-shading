// Frames the drawing: the camera keeps the fixed view's direction, but backs
// off far enough that the whole dome the Light moves on (and so every Light
// path and the bulb) fits inside the view, at any Around and Height. Up to
// FRAME_DISTANCE the framing stays put, so the bulb moves on screen as the
// Light comes nearer; past it the view zooms out with the Light.
//
// Plain maths, free of three.js, so the e2e tests can project points the same
// way.

import { CONE, CUBE, CYLINDER, SPHERE } from "../domain/forms";
import { fixedCameraPosition, lightPosition, type Vec3 } from "../domain/light";
import type { Form, Light } from "../domain/settings";

/** The camera's vertical field of view, in degrees. */
export const CAMERA_FOV = 24;
/** The Light distance the framing always has room for. */
export const FRAME_DISTANCE = 6;
/** How far past the bulb the Distance path (and its arrowhead) reaches. */
export const PATH_OVERSHOOT = 0.5;
/** Clear space, in CSS pixels, between the dome and the view's edges. */
const MARGIN = { side: 24, top: 22, bottom: 22 };

const DEG = Math.PI / 180;

export interface Framing {
  position: Vec3;
  target: Vec3;
}

interface Basis {
  x: Vec3;
  y: Vec3;
  z: Vec3;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The fixed view's camera axes, as three.js's lookAt makes them. */
function basis(): Basis {
  const p = fixedCameraPosition();
  const l = Math.hypot(p[0], p[1] - 1.1, p[2]);
  const z: Vec3 = [p[0] / l, (p[1] - 1.1) / l, p[2] / l];
  const xl = Math.hypot(z[2], z[0]);
  const x: Vec3 = [z[2] / xl, 0, -z[0] / xl];
  const y: Vec3 = [
    z[1] * x[2] - z[2] * x[1],
    z[2] * x[0] - z[0] * x[2],
    z[0] * x[1] - z[1] * x[0],
  ];
  return { x, y, z };
}

const BASIS = basis();

/** Points on the unit dome: its ground ring and its curve up to overhead. */
const DOME: Vec3[] = (() => {
  const pts: Vec3[] = [];
  for (let h = 0; h <= 90; h += 10)
    for (let a = 0; a < 360; a += 10) {
      const flat = Math.cos(h * DEG);
      pts.push([
        flat * Math.sin(a * DEG),
        Math.sin(h * DEG),
        flat * Math.cos(a * DEG),
      ]);
    }
  return pts;
})();

/** Normalised device coordinates of a point, seen from `eye` along BASIS. */
function ndc(p: Vec3, eye: Vec3, t: number, aspect: number): [number, number] {
  const v: Vec3 = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
  const depth = -dot(v, BASIS.z);
  if (depth <= 0) return [Infinity, Infinity];
  return [
    dot(v, BASIS.x) / (depth * t * aspect),
    dot(v, BASIS.y) / (depth * t),
  ];
}

interface UnitFit {
  /** Camera distance from the target, per unit of dome radius. */
  back: number;
  /** The target's height, per unit of dome radius. */
  lift: number;
}

function fitsAt(
  back: number,
  lift: number,
  t: number,
  aspect: number,
  r: { x: number; lo: number; hi: number },
): boolean {
  const eye: Vec3 = [
    BASIS.z[0] * back,
    lift + BASIS.z[1] * back,
    BASIS.z[2] * back,
  ];
  for (const p of DOME) {
    const [x, y] = ndc(p, eye, t, aspect);
    if (Math.abs(x) > r.x || y < r.lo || y > r.hi) return false;
  }
  return true;
}

const cache = new Map<string, UnitFit>();

/**
 * The tightest framing of the unit dome in a view this size: the nearest
 * camera, aimed at a point straight above the form (so the form stays
 * centred side to side), from which the dome fits inside the margins.
 */
function unitFit(width: number, height: number): UnitFit {
  const key = `${Math.round(width)}x${Math.round(height)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const t = Math.tan((CAMERA_FOV / 2) * DEG);
  const aspect = width / Math.max(1, height);
  const region = {
    x: Math.max(0.2, 1 - (2 * MARGIN.side) / width),
    hi: Math.max(0.1, 1 - (2 * MARGIN.top) / height),
    lo: Math.min(-0.1, -1 + (2 * MARGIN.bottom) / height),
  };
  const liftFor = (back: number): number | null => {
    for (let lift = -0.2; lift <= 1; lift += 0.01)
      if (fitsAt(back, lift, t, aspect, region)) return lift;
    return null;
  };
  let lo = 1;
  let hi = 40;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) / 2;
    if (liftFor(mid) === null) lo = mid;
    else hi = mid;
  }
  const fit = { back: hi, lift: liftFor(hi) ?? 0.4 };
  cache.set(key, fit);
  return fit;
}

/** Where the camera sits for a view this size and a Light this far away. */
export function frameView(
  view: { width: number; height: number },
  distance: number,
): Framing {
  const radius = Math.max(FRAME_DISTANCE, distance) + PATH_OVERSHOOT;
  const { back, lift } = unitFit(view.width, view.height);
  const target: Vec3 = [0, lift * radius, 0];
  const d = back * radius;
  return {
    target,
    position: [
      target[0] + BASIS.z[0] * d,
      target[1] + BASIS.z[1] * d,
      target[2] + BASIS.z[2] * d,
    ],
  };
}

/**
 * Where a world point lands in a view framed by `framing`, in CSS pixels
 * from the view's top-left.
 */
export function projectInView(
  p: Vec3,
  view: { width: number; height: number },
  framing: Framing,
): { x: number; y: number } {
  const t = Math.tan((CAMERA_FOV / 2) * DEG);
  const [x, y] = ndc(p, framing.position, t, view.width / view.height);
  return {
    x: ((x + 1) / 2) * view.width,
    y: ((1 - y) / 2) * view.height,
  };
}

// --- The drawing: the form and its Cast shadow ----------------------------------------------

/**
 * How far past the form's edge the Cast shadow is kept in frame. A low Light
 * throws it much further, but it is faint by then (CAST_SHADOW_FADE).
 */
const SHADOW_REACH = 3.2;

/** Points around the outside of a form, to frame it by. */
function formHull(form: Form): Vec3[] {
  const pts: Vec3[] = [];
  const ring = (y: number, r: number, n = 24) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      pts.push([r * Math.cos(a), y, r * Math.sin(a)]);
    }
  };
  if (form === "sphere") {
    const r = SPHERE.radius;
    for (let h = -80; h <= 80; h += 20)
      ring(r + r * Math.sin(h * DEG), r * Math.cos(h * DEG));
    pts.push([0, 2 * r, 0], [0, 0, 0]);
  } else if (form === "cube") {
    const s = CUBE.side / 2;
    for (const x of [-s, s])
      for (const z of [-s, s])
        for (const y of [0, CUBE.side]) pts.push([x, y, z]);
  } else if (form === "cylinder") {
    ring(0, CYLINDER.radius);
    ring(CYLINDER.height, CYLINDER.radius);
  } else {
    ring(0, CONE.radius);
    pts.push([0, CONE.height, 0]);
  }
  return pts;
}

/**
 * The form and where its Cast shadow falls on the ground: each hull point
 * pushed away from the Light down to the ground, kept within SHADOW_REACH of
 * the form.
 */
export function formAndShadow(form: Form, light: Light): Vec3[] {
  const hull = formHull(form);
  const l = lightPosition(light);
  const edge = Math.max(...hull.map((p) => Math.hypot(p[0], p[2])));
  const reach = edge + SHADOW_REACH;
  const out: Vec3[] = [...hull];
  for (const p of hull) {
    let x: number;
    let z: number;
    if (p[1] < l[1] - 1e-3) {
      const k = l[1] / (l[1] - p[1]);
      x = l[0] + (p[0] - l[0]) * k;
      z = l[2] + (p[2] - l[2]) * k;
    } else {
      // At or above the Light: the shadow runs off along the ground.
      x = p[0] + (p[0] - l[0]) * 100;
      z = p[2] + (p[2] - l[2]) * 100;
    }
    const d = Math.hypot(x, z);
    if (d > reach) {
      x *= reach / d;
      z *= reach / d;
    }
    out.push([x, 0, z]);
  }
  return out;
}
