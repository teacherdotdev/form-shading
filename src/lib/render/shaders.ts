// GLSL for the drawing. The tone ramps and lighting numbers are written in
// from `$lib/domain/tone` and `$lib/domain/light`, so the shader, the Value
// scale and the Light labels agree.

import {
  BOUNCE_FROM,
  BOUNCE_FULL,
  BOUNCE_LIGHT,
  DIFFUSE_WEIGHT,
  ROOM_LIGHT,
  ROOM_LIGHT_FLOOR,
  ROOM_LIGHT_REACH,
  SPECULAR_POWER,
  SPECULAR_WEIGHT,
} from "$lib/domain/light";
import {
  BLENDING_CURVE,
  HATCH_CELL_PX,
  CAST_SHADOW_FADE,
  CAST_SHADOW_FAR,
  CAST_SHADOW_NEAR,
  FORM_TONE_MAX,
  OCCLUSION_LINE,
  OCCLUSION_REACH,
  CROSS_HATCHING_LAYERS,
  DEEPEST_STROKES,
  HATCHING_LAYERS,
  OUTLINE_CONTACT_LIT,
  OUTLINE_DARKEST,
  OUTLINE_GROUND_REACH,
  OUTLINE_PLAIN,
  OUTLINE_RAMP,
  STIPPLING_MAX_DENSITY,
  STIPPLING_MERGE,
  STIPPLING_MERGE_GROWTH,
  STIPPLING_RAMP,
  TONE_FLOOR,
  TONE_GAMMA,
  VALUE_SCALE_STEPS,
  type Ramp,
} from "$lib/domain/tone";

const f = (n: number) => (Number.isInteger(n) ? `${n}.0` : `${n}`);
const rampExpr = (r: Ramp, t: string) =>
  `clamp((${t} - ${f(r.start)}) / ${f(r.end - r.start)}, 0.0, 1.0)`;

export const TECHNIQUE_INDEX = {
  hatching: 0,
  "cross-hatching": 1,
  stippling: 2,
  blending: 3,
} as const;

export const DISPLAY_INDEX = {
  shaded: 0,
  "guide-lines": 1,
  overlay: 2,
} as const;

export const FORM_INDEX = {
  sphere: 0,
  cube: 1,
  cylinder: 2,
  cone: 3,
} as const;

/** Uniforms shared by every drawing material. */
const COMMON_UNIFORMS = /* glsl */ `
uniform int uTechnique;
uniform int uDisplay;
uniform float uStraight;
uniform float uMark;
uniform float uPixelRatio;
uniform vec3 uLightPos;
uniform float uStrength;
`;

const NOISE = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 u = fract(p);
  u = u * u * (3.0 - 2.0 * u);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
`;

/** Paper colour, graphite colour and the paper's tooth. */
const PAPER = /* glsl */ `
const vec3 PAPER = vec3(0.957, 0.945, 0.918);
const vec3 GRAPHITE = vec3(0.17, 0.17, 0.19);
// Blending is smudged soft graphite, which goes deeper than a pencil line.
const vec3 SOFT_GRAPHITE = vec3(0.035, 0.035, 0.045);
const vec3 GUIDE = vec3(0.20, 0.42, 0.78);

// 0 in the paper's valleys, 1 on its peaks, at a fixed screen scale so the
// paper never seems to move.
float paperTooth(vec2 frag) {
  vec2 p = frag / uPixelRatio;
  float n = vnoise(p * 0.9) * 0.5 + vnoise(p * 2.3) * 0.3 + vnoise(p * 0.21) * 0.2;
  return n;
}
vec3 paperColour(vec2 frag) {
  float t = paperTooth(frag);
  return PAPER * (0.975 + 0.035 * t);
}
`;

const TONE = /* glsl */ `
float toneFromLightness(float l) {
  return pow(clamp((1.0 - l - ${f(TONE_FLOOR)}) / ${f(1 - TONE_FLOOR)}, 0.0, 1.0), ${f(TONE_GAMMA)})
    * ${f(FORM_TONE_MAX)};
}
`;

/** Turns a tone into graphite for each shading technique. */
const MARKS = /* glsl */ `
${TONE}

// Ordered rank inside a 4x4 block, so the first dots to appear are spread
// evenly instead of clumping (a cheap stand-in for blue noise).
float bayer4(vec2 cell) {
  vec2 m = mod(cell, 4.0);
  int i = int(m.x) + int(m.y) * 4;
  float v[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0,
                          3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (v[i] + 0.5) / 16.0;
}

// Hatching and Cross-hatching are drawn flat on the page, the way Stippling
// places dots: a grid of screen cells, each holding one short pencil stroke
// centred on a jittered seed. The form only sets which way the strokes run
// (dir1-3, unit screen directions), so spacing and width stay even in
// pixels everywhere, with no bunching at the edges.

// The three stroke families' screen directions when the strokes are Straight.
const vec2 STRAIGHT_1 = vec2(0.70710678, 0.70710678);
const vec2 STRAIGHT_2 = vec2(0.70710678, -0.70710678);
const vec2 STRAIGHT_3 = vec2(1.0, 0.0);

/** Screen pixels between stroke seeds at Medium. */
const float HATCH_CELL_PX = ${f(HATCH_CELL_PX)};

// One family of strokes. strength (0-1) turns on more strokes and presses
// harder as the tone darkens.
float strokeFamily(vec2 frag, vec2 dir, float strength, float seed, float shift) {
  if (strength <= 0.0) return 0.0;
  float cellPx = HATCH_CELL_PX * uMark * uPixelRatio;
  // shift moves the cell grid, so a set can sit between another's strokes.
  vec2 p = frag / cellPx + shift;
  vec2 base = floor(p);
  float halfLength = 1.55;
  float width = mix(0.8, 1.7, smoothstep(0.2, 1.0, strength)) * uMark * uPixelRatio;
  float aa = 0.75;
  float keep = 1.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 cell = base + vec2(float(x), float(y));
      vec2 key = cell + seed * 37.0;
      float rank = mix(bayer4(cell + seed), hash12(key + 5.3), 0.45);
      if (rank > strength * 1.05) continue;
      vec2 centre = cell + 0.5 + (hash22(key) - 0.5) * 0.4;
      // A couple of degrees of wobble, as by hand.
      float turn = (hash12(key + 9.1) - 0.5) * 0.07;
      vec2 d = vec2(dir.x * cos(turn) - dir.y * sin(turn),
                    dir.x * sin(turn) + dir.y * cos(turn));
      float len = halfLength * mix(0.75, 1.15, hash12(key + 2.7));
      vec2 q = p - centre;
      float t = clamp(dot(q, d), -len, len);
      float dist = length(q - d * t) * cellPx;
      // Tapered ends and uneven pressure, like a pencil stroke.
      float u = abs(t) / len;
      float w = width * mix(1.0, 0.35, u * u);
      float line = 1.0 - smoothstep(w * 0.5 - aa, w * 0.5 + aa, dist);
      float pressure = mix(0.45, 1.0, strength)
        * mix(0.7, 1.0, hash12(key + 4.4))
        * (0.8 + 0.2 * vnoise(vec2(t * 3.0, hash12(key) * 50.0)));
      keep *= 1.0 - line * pressure;
    }
  }
  return 1.0 - keep;
}

vec3 hatchLayers(float tone) {
  if (uTechnique == 0) {
    return vec3(${rampExpr(HATCHING_LAYERS[0], "tone")}, 0.0, 0.0);
  }
  return vec3(
    ${rampExpr(CROSS_HATCHING_LAYERS[0], "tone")},
    ${rampExpr(CROSS_HATCHING_LAYERS[1], "tone")},
    ${rampExpr(CROSS_HATCHING_LAYERS[2], "tone")}
  );
}

float hatchInk(float tone, vec2 frag, vec2 d1, vec2 d2, vec2 d3) {
  vec3 layers = hatchLayers(tone);
  float a = strokeFamily(frag, d1, layers.x, 1.0, 0.0);
  float b = strokeFamily(frag, d2, layers.y, 2.0, 0.0);
  float c = strokeFamily(frag, d3, layers.z, 3.0, 0.0);
  // The deepest darks get one more set, between the first set's strokes.
  float e = strokeFamily(frag, d1, ${rampExpr(DEEPEST_STROKES, "tone")}, 4.0, 0.5);
  return 1.0 - (1.0 - a) * (1.0 - b) * (1.0 - c) * (1.0 - e);
}

// The screen direction of the lines along which a guide coordinate stays
// the same: square to how fast it changes across the screen.
vec2 lineDirection(float across, vec2 fallback) {
  vec2 g = vec2(dFdx(across), dFdy(across));
  float len = length(g);
  return len < 1e-6 ? fallback : vec2(-g.y, g.x) / len;
}

float stippleInk(float tone, vec2 frag) {
  float merge = ${rampExpr(STIPPLING_MERGE, "tone")};
  float sparse = pow(${rampExpr(STIPPLING_RAMP, "tone")}, 1.3) * ${f(STIPPLING_MAX_DENSITY)};
  float density = sparse + (1.0 - sparse) * merge;
  float growth = pow(merge, 1.5) * ${f(STIPPLING_MERGE_GROWTH)};
  if (density <= 0.0) return 0.0;
  float cellSize = 4.0 * uMark * uPixelRatio;
  vec2 p = frag / cellSize;
  vec2 base = floor(p);
  float ink = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 cell = base + vec2(float(x), float(y));
      float rank = mix(bayer4(cell), hash12(cell + 7.1), 0.4);
      if (rank > density) continue;
      vec2 centre = cell + 0.2 + 0.6 * hash22(cell);
      float radius = mix(0.17, 0.34, sparse) * mix(0.8, 1.2, hash12(cell + 3.3)) + growth;
      float d = length(p - centre);
      float aa = 0.9 / cellSize;
      ink = max(ink, 1.0 - smoothstep(radius - aa, radius + aa, d));
    }
  }
  return ink * mix(0.95, 1.0, merge);
}

float blendInk(float tone, vec2 frag) {
  float smudge = (vnoise(frag / (uPixelRatio * 90.0)) - 0.5) * 0.06;
  float t = clamp(tone + smudge * tone, 0.0, 1.0);
  return 1.0 - pow(1.0 - t, ${f(BLENDING_CURVE)});
}

// Graphite sits on the paper's peaks and skips the valleys.
float onPaper(float ink, vec2 frag) {
  float tooth = paperTooth(frag);
  float grain = mix(0.62, 1.0, smoothstep(0.25, 0.75, tooth) * 0.6 + ink * 0.4);
  // Pressed hardest, the graphite fills the paper's tooth, so the deepest
  // darks (the Occlusion shadow) go solid.
  return ink * mix(grain, 1.0, smoothstep(0.9, 1.0, ink));
}

vec3 inkColour() {
  return uTechnique == 3 ? SOFT_GRAPHITE : GRAPHITE;
}

float techniqueInk(float tone, vec2 frag, vec2 d1, vec2 d2, vec2 d3) {
  float ink;
  if (uTechnique <= 1) ink = hatchInk(tone, frag, d1, d2, d3);
  else if (uTechnique == 2) ink = stippleInk(tone, frag);
  else ink = blendInk(tone, frag);
  return onPaper(ink, frag);
}
`;

const LIGHTING = /* glsl */ `
float roomLight(vec3 p, vec3 n, vec3 l) {
  float facingDown = max(-n.y, 0.0);
  float nearGround = 1.0 - smoothstep(0.0, ${f(ROOM_LIGHT_REACH)}, p.y);
  float across = length(l.xz);
  float away = across > 1e-6 ? -dot(n.xz, l.xz) / across : 0.0;
  return ${f(ROOM_LIGHT_FLOOR)}
    + ${f(ROOM_LIGHT)} * nearGround * (0.35 + 0.65 * smoothstep(0.0, 0.85, facingDown))
    + ${f(BOUNCE_LIGHT)} * smoothstep(${f(BOUNCE_FROM)}, ${f(BOUNCE_FULL)}, away)
      * smoothstep(0.05, 0.2, across);
}
float lightnessAt(vec3 p, vec3 n) {
  vec3 l = normalize(uLightPos - p);
  vec3 v = normalize(cameraPosition - p);
  vec3 h = normalize(l + v);
  float nl = dot(n, l);
  float diffuse = max(nl, 0.0) * ${f(DIFFUSE_WEIGHT)} * uStrength;
  float spec = nl > 0.0
    ? pow(max(dot(n, h), 0.0), ${f(SPECULAR_POWER)}) * ${f(SPECULAR_WEIGHT)} * uStrength
    : 0.0;
  return diffuse + spec + roomLight(p, n, l);
}
`;

/** How far the sphere's ring axes tip toward the viewer, in radians. */
const GUIDE_TILT_TOWARD_VIEWER = 0.24;

const CHUNKS = COMMON_UNIFORMS + NOISE + PAPER + MARKS;

/**
 * Each form's Guide lines, worked out per pixel (docs/adr/0001). Every set
 * gives (across, along) in world units: strokes run along lines of constant
 * `across`. The frame is tied to the camera, so the first two sets always run
 * about ±45° on screen and cross as diamonds, even when the view turns.
 */
const GUIDES = /* glsl */ `
uniform int uForm;
uniform vec4 uFormSize;
uniform vec3 uCamRight;
uniform vec3 uCamUp;

const float TILT_TOWARD_VIEWER = ${f(GUIDE_TILT_TOWARD_VIEWER)};
const float INV_SQRT2 = 0.70710678;

// Rings around an axis through a sphere's centre.
vec2 rings(vec3 q, vec3 axis, vec3 toEye, float r) {
  vec3 b1 = normalize(toEye - dot(toEye, axis) * axis);
  vec3 b2 = cross(axis, b1);
  float across = r * acos(clamp(dot(q, axis), -1.0, 1.0));
  // The seam where the angle wraps sits on the far side.
  float along = r * atan(dot(q, b2), dot(q, b1));
  return vec2(across, along);
}

// Strokes on one flat face, at ±45° to its edges. e1 is the edge the third
// set runs along. The first set is whichever diagonal looks closer to the
// sphere's first set on screen (upper-left to lower-right).
void faceGuides(vec3 p, vec3 n, vec3 e1, out vec2 g1, out vec2 g2, out vec2 g3) {
  vec3 e2 = cross(n, e1);
  vec3 dA = (e1 + e2) * INV_SQRT2;
  vec3 dB = (e1 - e2) * INV_SQRT2;
  vec2 sA = normalize(vec2(dot(dA, uCamRight), dot(dA, uCamUp)) + 1e-5);
  vec2 sB = normalize(vec2(dot(dB, uCamRight), dot(dB, uCamUp)) + 1e-5);
  vec2 diag = vec2(-INV_SQRT2, INV_SQRT2);
  bool aFirst = abs(dot(sA, diag)) >= abs(dot(sB, diag));
  vec3 d1 = aFirst ? dA : dB;
  vec3 d2 = aFirst ? dB : dA;
  g1 = vec2(dot(p, cross(n, d1)), dot(p, d1));
  g2 = vec2(dot(p, cross(n, d2)), dot(p, d2));
  g3 = vec2(dot(p, e2), dot(p, e1));
}

void formGuides(vec3 p, vec3 n, out vec2 g1, out vec2 g2, out vec2 g3) {
  vec3 up = vec3(0.0, 1.0, 0.0);
  if (uForm == 0) {
    float r = uFormSize.x;
    vec3 c = vec3(0.0, r, 0.0);
    vec3 q = normalize(p - c);
    vec3 v = normalize(cameraPosition - c);
    vec3 right = normalize(uCamRight - dot(uCamRight, v) * v);
    vec3 top = cross(v, right);
    // Ring axes point to the upper right and upper left on screen, tipped a
    // little toward the viewer so the rings curve instead of looking straight.
    float ct = cos(TILT_TOWARD_VIEWER);
    float st = sin(TILT_TOWARD_VIEWER);
    vec3 a1 = normalize(normalize(right + top) * ct + v * st);
    vec3 a2 = normalize(normalize(top - right) * ct + v * st);
    vec3 a3 = normalize(top * ct + v * st);
    g1 = rings(q, a1, v, r);
    g2 = rings(q, a2, v, r);
    g3 = rings(q, a3, v, r);
    return;
  }
  if (uForm == 2 && abs(n.y) < 0.5) {
    // Cylinder side: two helices at ±45°, plus rings for the third set.
    float r = uFormSize.x;
    vec3 toEye = cameraPosition;
    vec2 b1 = normalize(toEye.xz + 1e-5);
    vec2 b2 = vec2(-b1.y, b1.x);
    float s = -r * atan(dot(p.xz, b2), dot(p.xz, b1));
    float y = p.y;
    g1 = vec2((s + y) * INV_SQRT2, (s - y) * INV_SQRT2);
    g2 = vec2((s - y) * INV_SQRT2, (s + y) * INV_SQRT2);
    g3 = vec2(y, s);
    return;
  }
  if (uForm == 3 && n.y > -0.5) {
    // Cone side: lines winding down from the tip, tilted about ±45° to the
    // rings partway down. Near the tip they run toward it like the lines
    // from tip to base, so they never swirl there. Third set: rings.
    float r = uFormSize.x;
    float h = uFormSize.y;
    float twist = uFormSize.z;
    vec2 b1 = normalize(cameraPosition.xz + 1e-5);
    vec2 b2 = vec2(-b1.y, b1.x);
    float theta = -atan(dot(p.xz, b2), dot(p.xz, b1));
    float slant = length(vec2(length(p.xz), h - p.y));
    float around = theta * twist;
    // Slant grows downward, so (around - slant) leans the same way on
    // screen as the Cylinder's first set.
    g1 = vec2((around - slant) * INV_SQRT2, (around + slant) * INV_SQRT2);
    g2 = vec2((around + slant) * INV_SQRT2, (around - slant) * INV_SQRT2);
    g3 = vec2(slant, theta * r);
    return;
  }
  // Flat faces: the Cube and the ends of the Cylinder and Cone.
  vec3 e1 = cross(up, n);
  if (dot(e1, e1) < 0.01) {
    // A face lying flat: the Cube's top lines up with the world's axes; a
    // Cylinder end has no edges, so it follows the view.
    vec3 r = vec3(uCamRight.x, 0.0, uCamRight.z);
    e1 = uForm == 1 ? vec3(1.0, 0.0, 0.0) : normalize(r + 1e-5);
  }
  faceGuides(p, n, normalize(e1), g1, g2, g3);
}
`;

/**
 * The Sphere's drawn Guide lines: this many level rings and this many lines
 * through the poles. The Cylinder and Cone match their spacing.
 */
const SPHERE_RINGS = 9;
const ROUND_SPOKES = 12;
/** In Overlay, how strong and how wide the Guide lines are drawn. */
const OVERLAY_GUIDE_STRENGTH = 0.4;
const OVERLAY_GUIDE_WIDTH = 0.65;

/**
 * The Guide lines as drawn (the Guide lines and Overlay Display modes): each
 * form's true surface lines, upright, with no tilt (docs/adr/0001). Level
 * rings and lines straight up and down (from the tip on the Cone, through
 * the poles on the Sphere); lines along the edges on flat faces. These
 * deliberately don't match the tilted lines the Follow form strokes run
 * along (formGuides), so students see the strokes describe the form rather
 * than trace the lines. Returns how much line covers the pixel, 0 to 1;
 * `k` scales the lines' width.
 */
const DRAWN_GUIDES = /* glsl */ `
const float TAU = 6.2831853;
const float PI = 3.14159265;
const float RINGS = ${f(SPHERE_RINGS)};
const float SPOKES = ${f(ROUND_SPOKES)};

// A line wherever c is a whole number, k pixels or so wide.
float gLine(float c, float k) {
  float x = abs(fract(c) - 0.5);
  float w = fwidth(c) * k;
  return smoothstep(0.5 - w * 1.3, 0.5 - w * 0.2, x);
}

// Lines out from the up axis, SPOKES of them, meeting at the seam. Their
// width is read from a copy turned half a turn, so the seam doesn't draw a
// line of its own.
float spokes(vec2 xz, float k) {
  float c = atan(xz.y, xz.x) / TAU * SPOKES;
  float x = abs(fract(c) - 0.5);
  float w = min(fwidth(c), fwidth(mod(c + 0.5 * SPOKES, SPOKES))) * k;
  return smoothstep(0.5 - w * 1.3, 0.5 - w * 0.2, x);
}

float drawnGuides(vec3 p, vec3 n, float k) {
  float r = uFormSize.x;
  // The rings' spacing on a unit Sphere, used for every form.
  float period = PI / RINGS;
  if (uForm == 0) {
    // Sphere: RINGS latitude rings level with the ground (the middle one
    // the equator, none at the poles), and lines through the poles.
    vec3 q = normalize(p - vec3(0.0, r, 0.0));
    float lat = gLine(acos(clamp(q.y, -1.0, 1.0)) / PI * RINGS + 0.5, k);
    // The lines through the poles bunch up there; fade them over the caps
    // above the top ring and below the bottom one.
    float cap = cos(PI / RINGS * 0.5);
    float lon = spokes(q.xz, k) * smoothstep(cap, cap - 0.06, abs(q.y));
    return max(lat, lon);
  }
  bool side = (uForm == 2 && abs(n.y) < 0.5) || (uForm == 3 && n.y > -0.5 && n.y < 0.99);
  if (side) {
    // Cylinder and Cone sides: level rings, and lines straight up the
    // Cylinder or from the Cone's tip down to its base.
    float rings = gLine(p.y / period, k);
    float lines = spokes(p.xz, k);
    if (uForm == 3) {
      // Thin the Cone's lines toward the tip, where they crowd together.
      float h = uFormSize.y;
      lines *= smoothstep(0.92 * h, 0.75 * h, p.y);
    }
    return max(rings, lines);
  }
  if (abs(n.y) > 0.5 && uForm != 1) {
    // A round end: rings about its centre, and lines out from it.
    float rad = length(p.xz);
    return max(gLine(rad / period, k), spokes(p.xz, k) * smoothstep(0.05, 0.25, rad));
  }
  // The Cube's faces: lines parallel to its edges.
  vec3 up = vec3(0.0, 1.0, 0.0);
  vec3 e1 = cross(up, n);
  vec3 e2 = up;
  if (dot(e1, e1) < 0.01) {
    e1 = vec3(1.0, 0.0, 0.0);
    e2 = vec3(0.0, 0.0, 1.0);
  }
  e1 = normalize(e1);
  return max(gLine(dot(p, e1) / period, k), gLine(dot(p, e2) / period, k));
}
`;

export const formVertex = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const formFragment = /* glsl */ `
${CHUNKS}
${LIGHTING}
${GUIDES}
${DRAWN_GUIDES}
uniform float uSwatch;
/** The Value scale's visibility, as it fades for Hide controls. */
uniform float uChrome;
uniform float uContactSize;

// The Occlusion shadow on the form (formOcclusion in $lib/domain/tone):
// darkest along the bottom, where it meets the ground (contactDistance in
// $lib/domain/forms).
float formOcclusion(vec3 p, float nl) {
  float fromContact = max(p.y, 0.0);
  float shadow = 1.0 - smoothstep(0.0, 0.4, nl);
  float o = 1.0 - smoothstep(0.0, ${f(OCCLUSION_REACH)} * uContactSize, fromContact);
  float line = 1.0 - smoothstep(0.0, ${f(OCCLUSION_LINE)} * uContactSize, fromContact);
  float deep = o * o * shadow;
  return deep + (1.0 - deep) * line;
}
varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vUv;

const float STEPS[${VALUE_SCALE_STEPS.length}] = float[](${VALUE_SCALE_STEPS.map(f).join(", ")});

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec3 paper = paperColour(frag);
  float tone;
  vec2 d1 = STRAIGHT_1, d2 = STRAIGHT_2, d3 = STRAIGHT_3;

  if (uSwatch > 0.5) {
    // The Value scale: equal steps from lightest to darkest.
    float n = float(${VALUE_SCALE_STEPS.length});
    float i = min(floor(vUv.x * n), n - 1.0);
    float cx = fract(vUv.x * n);
    if (cx < 0.06 || cx > 0.94) { gl_FragColor = vec4(paper, 1.0); return; }
    tone = STEPS[int(i)];
    float ink = techniqueInk(tone, frag, d1, d2, d3);
    gl_FragColor = vec4(mix(paper, inkColour(), ink * uChrome), 1.0);
    return;
  }

  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  float occlusion = formOcclusion(vWorldPos, dot(n, normalize(uLightPos - vWorldPos)));
  // Right at the contact it shuts out the Reflected light and Room light too.
  tone = max(toneFromLightness(lightnessAt(vWorldPos, n) * (1.0 - occlusion)), occlusion);

  vec2 g1, g2, g3;
  formGuides(vWorldPos, n, g1, g2, g3);

  if (uStraight < 0.5) {
    // The strokes run along the form's tilted stroke lines, as they appear
    // on screen. (The drawn Guide lines are upright; see drawnGuides.)
    d1 = lineDirection(g1.x, STRAIGHT_2);
    d2 = lineDirection(g2.x, STRAIGHT_1);
    d3 = lineDirection(g3.x, STRAIGHT_3);
  }

  float ink = uDisplay == 1 ? 0.0 : techniqueInk(tone, frag, d1, d2, d3);
  vec3 colour = mix(paper, inkColour(), ink);

  if (uDisplay != 0) {
    // Overlay: faint and thin, so the shading reads first.
    bool overlay = uDisplay == 2;
    float g = drawnGuides(vWorldPos, n, overlay ? ${f(OVERLAY_GUIDE_WIDTH)} : 1.0);
    colour = mix(colour, GUIDE, g * (overlay ? ${f(OVERLAY_GUIDE_STRENGTH)} : 0.9));
  }
  gl_FragColor = vec4(colour, 1.0);
}
`;

export const groundVertex = /* glsl */ `
varying vec3 vWorldPos;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const SDF = /* glsl */ `
uniform int uForm;
uniform vec4 uFormSize;
// A cone standing on its base: radius r at the bottom, a point at height h.
float sdCone(vec3 p, float r, float h) {
  float hh = h * 0.5;
  vec2 q = vec2(length(p.xz), p.y - hh);
  vec2 k1 = vec2(0.0, hh);
  vec2 k2 = vec2(-r, 2.0 * hh);
  vec2 ca = vec2(q.x - min(q.x, q.y < 0.0 ? r : 0.0), abs(q.y) - hh);
  vec2 cb = q - k1 + k2 * clamp(dot(k1 - q, k2) / dot(k2, k2), 0.0, 1.0);
  float s = (cb.x < 0.0 && ca.y < 0.0) ? -1.0 : 1.0;
  return s * sqrt(min(dot(ca, ca), dot(cb, cb)));
}
float sdForm(vec3 p) {
  if (uForm == 0) {
    return length(p - vec3(0.0, uFormSize.x, 0.0)) - uFormSize.x;
  }
  if (uForm == 1) {
    float h = uFormSize.x * 0.5;
    vec3 q = abs(p - vec3(0.0, h, 0.0)) - vec3(h);
    return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
  }
  if (uForm == 2) {
    float r = uFormSize.x;
    float hh = uFormSize.y * 0.5;
    vec2 d = abs(vec2(length(p.xz), p.y - hh)) - vec2(r, hh);
    return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
  }
  return sdCone(p, uFormSize.x, uFormSize.y);
}
`;

export const groundFragment = /* glsl */ `
${CHUNKS}
${SDF}
uniform float uSoftness;
uniform vec3 uGroundAxis;
uniform float uContactSize;
varying vec3 vWorldPos;

// How much of the Light reaches this spot on the ground: 1 in full light, 0
// in full shadow, soft in between.
float lightReaching(vec3 ro) {
  vec3 toLight = uLightPos - ro;
  float tmax = length(toLight);
  vec3 rd = toLight / tmax;
  if (rd.y <= 0.0005) return 0.0;
  float res = 1.0;
  float t = 0.03;
  for (int i = 0; i < 64; i++) {
    float h = sdForm(ro + rd * t);
    res = min(res, uSoftness * h / t);
    t += clamp(h, 0.015, 0.3);
    if (res < 0.002 || t > tmax) break;
  }
  res = clamp(res, 0.0, 1.0);
  return res * res * (3.0 - 2.0 * res);
}

void main() {
  if (uDisplay == 1) discard;
  vec3 p = vWorldPos;
  float r = length(p.xz);
  float fade = 1.0 - smoothstep(4.0, 6.5, r);
  if (fade <= 0.0) discard;
  float shade = 1.0 - lightReaching(p);
  // One tone for the Cast shadow and the Occlusion shadow together, so they
  // read as one shadow (groundTone() in domain/tone): the Occlusion shadow
  // deepens the Cast shadow toward black at the contact, and where no Cast
  // shadow falls it is only a thin line hugging the base.
  float fromForm = max(sdForm(p), 0.0);
  float fall = smoothstep(0.0, ${f(CAST_SHADOW_FADE)}, fromForm);
  float castTone = shade * mix(${f(CAST_SHADOW_NEAR)}, ${f(CAST_SHADOW_FAR)}, fall)
    * clamp(0.7 + 0.3 * uStrength, 0.6, 1.0);
  float pool = (1.0 - smoothstep(0.0, ${f(OCCLUSION_REACH)} * uContactSize, fromForm)) * shade;
  float line = 1.0 - smoothstep(0.0, ${f(OCCLUSION_LINE)} * uContactSize, fromForm);
  float tone = castTone + (1.0 - castTone) * pool;
  tone = tone + (1.0 - tone) * line;
  if (tone <= 0.003) discard;

  vec2 frag = gl_FragCoord.xy;
  vec2 d1 = STRAIGHT_1, d2 = STRAIGHT_2, d3 = STRAIGHT_3;
  if (uStraight < 0.5) {
    // The first strokes lie flat on the ground, running across the view;
    // the crossing sets go diagonally across the page, as on the handouts.
    d1 = lineDirection(dot(p.xz, uGroundAxis.xz), STRAIGHT_3);
  }
  float ink = techniqueInk(tone, frag, d1, d2, d3);
  gl_FragColor = vec4(inkColour(), ink * fade);
}
`;

export const paperVertex = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.999, 1.0);
}
`;

export const paperFragment = /* glsl */ `
uniform float uPixelRatio;
${NOISE}
${PAPER}
void main() {
  gl_FragColor = vec4(paperColour(gl_FragCoord.xy), 1.0);
}
`;

/**
 * The Outline's width in device pixels for the tone just inside the edge at
 * a point `y` above the ground (outlineWidth in $lib/domain/tone): twice the
 * plain width on the darkest edge, thinning toward the Light and gone by
 * Highlight tones, and full where the form meets the ground. `seen` (0 to 1)
 * fades out edges the viewer can't see. In the Guide lines Display mode it
 * stays plain and even.
 */
const OUTLINE = /* glsl */ `
${COMMON_UNIFORMS}
${TONE}
${LIGHTING}
float outlinePx(float tone, float y, float seen, float nl) {
  float scale = uMark * uPixelRatio;
  if (uDisplay == 1) return ${f(OUTLINE_PLAIN)} * scale * seen;
  float lit = smoothstep(${f(OUTLINE_RAMP.start)}, ${f(OUTLINE_RAMP.end)}, tone);
  // Along the ground: full on the shadow side, only the thin contact line on
  // the lit side.
  float thin = ${f(OUTLINE_CONTACT_LIT / OUTLINE_DARKEST)};
  float contact = thin + (1.0 - thin) * (1.0 - smoothstep(0.0, 0.4, nl));
  float ground = (1.0 - smoothstep(0.0, ${f(OUTLINE_GROUND_REACH)}, y)) * seen * contact;
  return ${f(OUTLINE_DARKEST)} * scale * max(lit, ground);
}
`;

/**
 * The Outline around curved forms: the form drawn again inside out, pushed
 * out on screen by the Outline's width at each point.
 */
export const outlineVertex = /* glsl */ `
${OUTLINE}
uniform vec2 uResolution;
uniform vec3 uCentre;
uniform int uForm;
uniform vec4 uFormSize;
varying float vAlpha;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec3 n = normalize(mat3(modelMatrix) * normal);
  // The rim of a flat base (the Cylinder's and Cone's) belongs to the side
  // just above it, not the face pressed to the ground: the ground face would
  // count as the shadow side and draw a dark crescent along a lit base.
  if (n.y < -0.5) n = normalize(vec3(world.x - uCentre.x, 0.0, world.z - uCentre.z) + 1e-6);
  vec3 v = normalize(cameraPosition - world.xyz);
  // The surface just inside the edge faces square to the view.
  vec3 edgeNormal = n - dot(n, v) * v;
  edgeNormal = length(edgeNormal) > 1e-4 ? normalize(edgeNormal) : n;
  float tone = toneFromLightness(lightnessAt(world.xyz, edgeNormal));
  // Seen from above, just inside the Cylinder's far rim is its top.
  if (uForm == 2 && position.y > uFormSize.y - 1e-3) {
    float top = toneFromLightness(lightnessAt(world.xyz, vec3(0.0, 1.0, 0.0)));
    tone = mix(tone, top, smoothstep(0.0, 0.15, v.y));
  }
  float nl = dot(edgeNormal, normalize(uLightPos - world.xyz));
  float px = outlinePx(tone, world.y, 1.0, nl);
  // Thinner than a pixel and a half, it fades instead of thinning, so it
  // never breaks up into dots.
  vAlpha = clamp(px / 1.5, 0.0, 1.0);
  vAlpha *= vAlpha;
  px = max(px, 1.5);

  vec4 clip = projectionMatrix * viewMatrix * world;
  vec4 centre = projectionMatrix * modelViewMatrix * vec4(uCentre, 1.0);
  vec2 dir = clip.xy / clip.w - centre.xy / centre.w;
  dir.x *= uResolution.x / uResolution.y;
  dir = normalize(dir + 1e-6);
  dir.x *= uResolution.y / uResolution.x;
  clip.xy += dir * (px * 2.0 / uResolution.y) * clip.w;
  gl_Position = clip;
}
`;

export const outlineFragment = /* glsl */ `
const vec3 OUTLINE_INK = vec3(0.16, 0.16, 0.18);
varying float vAlpha;
void main() {
  if (vAlpha < 0.01) discard;
  gl_FragColor = vec4(OUTLINE_INK, vAlpha);
}
`;

/**
 * Fold edges (the Cube's edges, the Cylinder's and Cone's rims): one short
 * band per edge, drawn flat on screen with round ends. Its width at each end
 * follows the darker of the two faces the viewer can see there; a face
 * turned away doesn't count, so an edge on the rim follows the face in front.
 */
export const edgeVertex = /* glsl */ `
${OUTLINE}
attribute vec3 iStart;
attribute vec3 iEnd;
attribute vec3 iNormalA;
attribute vec3 iNormalB;
uniform vec2 uResolution;
varying vec4 vSeg;
varying vec2 vRad;

float endPx(vec3 p) {
  vec3 v = normalize(cameraPosition - p);
  vec3 na = normalize(mat3(modelMatrix) * iNormalA);
  vec3 nb = normalize(mat3(modelMatrix) * iNormalB);
  float seenA = smoothstep(0.0, 0.12, dot(na, v));
  float seenB = smoothstep(0.0, 0.12, dot(nb, v));
  float tone = max(
    toneFromLightness(lightnessAt(p, na)) * seenA,
    toneFromLightness(lightnessAt(p, nb)) * seenB);
  // Which way the edge faces the Light: as the face the viewer sees more of.
  vec3 l = normalize(uLightPos - p);
  float nl = seenA >= seenB ? dot(na, l) : dot(nb, l);
  return outlinePx(tone, p.y, max(seenA, seenB), nl);
}

void main() {
  vec3 wa = (modelMatrix * vec4(iStart, 1.0)).xyz;
  vec3 wb = (modelMatrix * vec4(iEnd, 1.0)).xyz;
  vec4 a = projectionMatrix * viewMatrix * vec4(wa, 1.0);
  vec4 b = projectionMatrix * viewMatrix * vec4(wb, 1.0);
  vec2 pa = (a.xy / a.w * 0.5 + 0.5) * uResolution;
  vec2 pb = (b.xy / b.w * 0.5 + 0.5) * uResolution;
  float ra = endPx(wa) * 0.5;
  float rb = endPx(wb) * 0.5;
  vSeg = vec4(pa, pb);
  vRad = vec2(ra, rb);

  // position.x is the side (-1, 1), position.y the end (0, 1).
  vec2 along = pb - pa;
  along = length(along) > 1e-4 ? normalize(along) : vec2(1.0, 0.0);
  vec2 across = vec2(-along.y, along.x);
  float reach = max(max(ra, rb), 0.5) + 1.5;
  bool atEnd = position.y > 0.5;
  vec2 pix = (atEnd ? pb : pa) + across * position.x * reach
    + along * (atEnd ? reach : -reach);
  vec4 clip = atEnd ? b : a;
  gl_Position = vec4((pix / uResolution * 2.0 - 1.0) * clip.w, clip.z, clip.w);
}
`;

export const edgeFragment = /* glsl */ `
const vec3 OUTLINE_INK = vec3(0.16, 0.16, 0.18);
uniform vec2 uViewOffset;
varying vec4 vSeg;
varying vec2 vRad;
void main() {
  vec2 p = gl_FragCoord.xy - uViewOffset;
  vec2 ab = vSeg.zw - vSeg.xy;
  float h = clamp(dot(p - vSeg.xy, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
  float d = length(p - vSeg.xy - ab * h);
  float r = mix(vRad.x, vRad.y, h);
  // Soft edge, and under a pixel wide it fades instead of thinning.
  float alpha = clamp(max(r, 0.5) + 0.5 - d, 0.0, 1.0) * clamp(r * 2.0, 0.0, 1.0);
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(OUTLINE_INK, alpha);
}
`;
