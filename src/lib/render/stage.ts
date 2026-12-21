// The three.js side: one canvas, drawn on demand (nothing animates unless a
// student changes something), split into one panel per shading technique.

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import {
  fixedCameraPosition,
  lightPosition,
  lightStrength,
  type Vec3,
} from "$lib/domain/light";
import { CONE, contactSize, CUBE, CYLINDER, SPHERE } from "$lib/domain/forms";
import type { Form, MarkSize, Settings, Technique } from "$lib/domain/settings";
import type { LightPaths } from "$lib/state/ui.svelte";
import {
  CAMERA_FOV,
  FRAME_DISTANCE,
  frameView,
  PATH_OVERSHOOT,
} from "$lib/ui/framing";
import { buildForm, CONE_TWIST, edgeLines, type FormMesh } from "./geometry";
import {
  DISPLAY_INDEX,
  FORM_INDEX,
  TECHNIQUE_INDEX,
  formFragment,
  formVertex,
  groundFragment,
  groundVertex,
  edgeFragment,
  edgeVertex,
  outlineFragment,
  outlineVertex,
  paperFragment,
  paperVertex,
} from "./shaders";

export const MARK_SCALE: Record<MarkSize, number> = {
  fine: 0.75,
  medium: 1,
  bold: 1.45,
};

/**
 * The Light path's colour: sky blue (#7cc4f5) at 80% over the paper, drawn
 * solid so overlapping bits of the line don't show darker.
 */
const PATH_COLOUR = 0x94cdf3;
/** Where the path passes behind the form: fainter, and dashed. */
const PATH_HIDDEN_COLOUR = 0xc2dcf0;
/** The path's width on screen, in CSS pixels. */
const PATH_WIDTH = 1.75;
/** How far from the bulb, along the path, its arrowheads sit (at Distance 6). */
const ARROW_GAP = 0.6;
const NO_PATHS: LightPaths = { around: false, height: false, distance: false };

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Panel {
  technique: Technique;
  /** Where the form is drawn, in CSS pixels from the canvas's top-left. */
  view: Rect;
  /** Where the Value scale is drawn, if anywhere. */
  scale: Rect | null;
  /**
   * How far the drawing may spread past its view (the paper around it),
   * when the view has been slid away from where it was laid out.
   */
  cell?: Rect;
}

interface FormParts {
  mesh: FormMesh;
  body: THREE.Mesh;
  outline: THREE.Mesh;
  edges: THREE.Mesh | null;
  group: THREE.Group;
}

const FORM_SIZE: Record<Form, THREE.Vector4> = {
  sphere: new THREE.Vector4(SPHERE.radius, 0, 0, 0),
  cube: new THREE.Vector4(CUBE.side, 0, 0, 0),
  cylinder: new THREE.Vector4(CYLINDER.radius, CYLINDER.height, 0, 0),
  cone: new THREE.Vector4(CONE.radius, CONE.height, CONE_TWIST, 0),
};

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  private scene = new THREE.Scene();
  /**
   * The Light paths, drawn after each panel's drawing over its whole cell
   * (not just the drawing's view), so they still show where the Light is
   * above the view.
   */
  private pathScene = new THREE.Scene();
  /** The paper, laid over the whole canvas before any panel is drawn. */
  private paperScene = new THREE.Scene();
  private scaleScene = new THREE.Scene();
  private scaleCamera = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
  private shared = {
    uTechnique: { value: 0 },
    uDisplay: { value: 0 },
    uStraight: { value: 0 },
    uMark: { value: 1 },
    uPixelRatio: { value: 1 },
    uLightPos: { value: new THREE.Vector3() },
    uStrength: { value: 1 },
  };
  private formMaterial: THREE.ShaderMaterial;
  private groundMaterial: THREE.ShaderMaterial;
  private outlineMaterial: THREE.ShaderMaterial;
  private edgeMaterial: THREE.ShaderMaterial;
  private parts = new Map<Form, FormParts>();
  private current: FormParts | null = null;
  private controls: OrbitControls | null = null;
  private onCameraChange: () => void;
  private scaleUniforms!: { uChrome: { value: number } };
  private lastSettings: Settings | null = null;
  private lastPanels: Panel[] = [];
  private paths = new THREE.Group();
  private pathMaterial = new LineMaterial({
    color: PATH_COLOUR,
    linewidth: PATH_WIDTH,
    depthWrite: false,
  });
  private hiddenPathMaterial = new LineMaterial({
    color: PATH_HIDDEN_COLOUR,
    linewidth: PATH_WIDTH,
    dashed: true,
    dashSize: 0.14,
    gapSize: 0.12,
    depthFunc: THREE.GreaterDepth,
    depthWrite: false,
  });
  private arrowMaterial = new THREE.MeshBasicMaterial({
    color: PATH_COLOUR,
    depthWrite: false,
  });
  private arrowGeometry = new THREE.ConeGeometry(0.1, 0.3, 12);
  private shownPaths: LightPaths = NO_PATHS;
  private pathsKey = "";

  constructor(canvas: HTMLCanvasElement, onCameraChange: () => void) {
    this.onCameraChange = onCameraChange;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      preserveDrawingBuffer: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.autoClear = false;
    this.renderer.setClearColor(0xf4f1ea, 1);

    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 200);

    const paper = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        vertexShader: paperVertex,
        fragmentShader: paperFragment,
        uniforms: { uPixelRatio: this.shared.uPixelRatio },
        depthTest: false,
        depthWrite: false,
      }),
    );
    paper.frustumCulled = false;
    this.paperScene.add(paper);

    this.formMaterial = new THREE.ShaderMaterial({
      vertexShader: formVertex,
      fragmentShader: formFragment,
      uniforms: {
        ...this.shared,
        uSwatch: { value: 0 },
        uChrome: { value: 1 },
        uContactSize: { value: 1 },
        uForm: { value: 0 },
        uFormSize: { value: new THREE.Vector4() },
        uCamRight: { value: new THREE.Vector3(1, 0, 0) },
        uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      },
      side: THREE.DoubleSide,
    });

    this.groundMaterial = new THREE.ShaderMaterial({
      vertexShader: groundVertex,
      fragmentShader: groundFragment,
      uniforms: {
        ...this.shared,
        uForm: { value: 0 },
        uFormSize: { value: new THREE.Vector4() },
        uSoftness: { value: 10 },
        uContactSize: { value: 1 },
        uGroundAxis: { value: new THREE.Vector3(0, 0, 1) },
      },
      transparent: true,
      depthWrite: false,
    });
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 14).rotateX(-Math.PI / 2),
      this.groundMaterial,
    );
    ground.renderOrder = 5;
    this.scene.add(ground);

    this.outlineMaterial = new THREE.ShaderMaterial({
      vertexShader: outlineVertex,
      fragmentShader: outlineFragment,
      uniforms: {
        ...this.shared,
        uResolution: { value: new THREE.Vector2(1, 1) },
        uCentre: { value: new THREE.Vector3() },
        uForm: { value: 0 },
        uFormSize: { value: new THREE.Vector4() },
      },
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    });

    this.edgeMaterial = new THREE.ShaderMaterial({
      vertexShader: edgeVertex,
      fragmentShader: edgeFragment,
      uniforms: {
        ...this.shared,
        uResolution: { value: new THREE.Vector2(1, 1) },
        uViewOffset: { value: new THREE.Vector2() },
      },
      // The band's corners are placed on screen, so its winding can flip.
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
    });

    const swatch = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0),
      this.formMaterial.clone(),
    );
    const swatchMaterial = swatch.material as THREE.ShaderMaterial;
    // clone() copies uniform values; keep the shared ones live.
    Object.assign(swatchMaterial.uniforms, this.shared, {
      uSwatch: { value: 1 },
      uChrome: { value: 1 },
    });
    this.scaleUniforms = swatchMaterial.uniforms as typeof this.scaleUniforms;
    this.scaleScene.add(swatch);

    this.pathScene.add(this.paths);
  }

  /** Where the fixed view aims, for the view drawn last. */
  private target = new THREE.Vector3(0, 1.1, 0);

  /**
   * Places the fixed view's camera for a view this size, backed off far
   * enough that the Light's whole dome (its paths and bulb) fits.
   */
  private frame(view: Rect) {
    const f = frameView(view, this.lastSettings?.light.distance ?? 6);
    this.target.set(...f.target);
    if (this.controls) return;
    this.camera.position.set(...f.position);
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
  }

  private formParts(form: Form): FormParts {
    const cached = this.parts.get(form);
    if (cached) return cached;
    const mesh = buildForm(form);
    const group = new THREE.Group();
    const body = new THREE.Mesh(mesh.geometry, this.formMaterial);
    body.renderOrder = 1;
    const outline = new THREE.Mesh(mesh.geometry, this.outlineMaterial);
    outline.renderOrder = 2;
    outline.visible = mesh.hull;
    group.add(body, outline);
    let edges: THREE.Mesh | null = null;
    if (mesh.edgeAngle < 90) {
      edges = new THREE.Mesh(
        edgeLines(mesh.geometry, mesh.edgeAngle, mesh.centre),
        this.edgeMaterial,
      );
      edges.frustumCulled = false;
      // Before the ground, so where an edge meets the near-black Occlusion
      // shadow the shadow darkens it too, instead of the pencil-grey line
      // showing lighter on top.
      edges.renderOrder = 4;
      group.add(edges);
    }
    const parts = { mesh, body, outline, edges, group };
    this.parts.set(form, parts);
    return parts;
  }

  /** Lets the student turn the view, or puts it back to the fixed view. */
  setRotate(on: boolean) {
    this.wantRotate = on;
    // The controls start from the framed view, so wait for the first one.
    if (on && !this.lastPanels[0]) return;
    if (on && !this.controls) {
      this.frame(this.lastPanels[0].view);
      this.controls = new OrbitControls(this.camera, this.renderer.domElement);
      this.controls.target.copy(this.target);
      this.controls.enablePan = false;
      const back = this.camera.position.distanceTo(this.target);
      this.controls.minDistance = back * 0.5;
      this.controls.maxDistance = back * 1.5;
      this.controls.maxPolarAngle = Math.PI * 0.49;
      // The controls aim at the origin when made; aim them back at the form
      // now, or the view jumps on the first drag.
      this.controls.update();
      this.redraw();
      this.controls.addEventListener("change", () => {
        this.redraw();
        this.onCameraChange();
      });
    } else if (!on && this.controls) {
      this.controls.dispose();
      this.controls = null;
      const view = this.lastPanels[0]?.view;
      if (view) this.frame(view);
      this.redraw();
      this.onCameraChange();
    }
  }

  get eye(): Vec3 {
    const p = this.camera.position;
    return [p.x, p.y, p.z];
  }

  resize(width: number, height: number) {
    this.renderer.setSize(width, height, false);
  }

  private applySettings(s: Settings) {
    const parts = this.formParts(s.form);
    if (this.current !== parts) {
      if (this.current) this.scene.remove(this.current.group);
      this.scene.add(parts.group);
      this.current = parts;
    }
    const mark = MARK_SCALE[s.markSize];
    const dpr = this.renderer.getPixelRatio();
    const u = this.shared;
    u.uDisplay.value = DISPLAY_INDEX[s.displayMode];
    u.uStraight.value = s.strokeDirection === "straight" ? 1 : 0;
    u.uMark.value = mark;
    u.uPixelRatio.value = dpr;
    const lp = lightPosition(s.light);
    u.uLightPos.value.set(lp[0], lp[1], lp[2]);
    u.uStrength.value = lightStrength(s.light);

    const fu = this.formMaterial.uniforms;
    fu.uForm.value = FORM_INDEX[s.form];
    fu.uFormSize.value.copy(FORM_SIZE[s.form]);
    // The Guide lines are tilted to the view, so they follow the camera.
    this.camera.updateMatrixWorld();
    fu.uCamRight.value.setFromMatrixColumn(this.camera.matrixWorld, 0);
    fu.uCamUp.value.setFromMatrixColumn(this.camera.matrixWorld, 1);

    const gu = this.groundMaterial.uniforms;
    gu.uForm.value = FORM_INDEX[s.form];
    gu.uFormSize.value.copy(FORM_SIZE[s.form]);
    const far = (s.light.distance - 3) / 9;
    // Sharp enough that each form's shadow keeps its shape (the Cone's
    // narrows to the shadow of its tip); a nearer Light gives a crisper edge.
    gu.uSoftness.value = 30 - 14 * far;
    gu.uContactSize.value = contactSize(s.form);
    fu.uContactSize.value = contactSize(s.form);
    const fwd = new THREE.Vector3();
    this.camera.getWorldDirection(fwd);
    fwd.y = 0;
    fwd.normalize();
    gu.uGroundAxis.value.copy(fwd);

    const ou = this.outlineMaterial.uniforms;
    ou.uCentre.value.copy(parts.mesh.centre);
    ou.uForm.value = FORM_INDEX[s.form];
    ou.uFormSize.value.copy(FORM_SIZE[s.form]);
  }

  private glRect(r: Rect): [number, number, number, number] {
    const h = this.renderer.domElement.clientHeight;
    return [r.x, h - r.y - r.height, r.width, r.height];
  }

  /**
   * How visible the controls drawn on the canvas are (the Light paths and
   * the Value scale), from 0 to 1, as they fade for Hide controls.
   */
  private chrome = 1;

  private aim(view: Rect) {
    this.frame(view);
    this.camera.aspect = view.width / Math.max(1, view.height);
    this.camera.updateProjectionMatrix();
  }

  render(
    settings: Settings,
    panels: Panel[],
    paths: LightPaths = NO_PATHS,
    chrome = 1,
  ) {
    this.lastSettings = settings;
    this.lastPanels = panels;
    this.shownPaths = paths;
    this.chrome = chrome;
    this.redraw();
    // A farther Light or a resized view moves the camera, so what's laid
    // out over the drawing (the bulb, the labels) must be placed again.
    const view = panels[0]?.view;
    const l = settings.light;
    const key = !view
      ? ""
      : `${Math.max(FRAME_DISTANCE, l.distance)}:${view.width}x${view.height}`;
    if (key !== this.framingKey) {
      this.framingKey = key;
      this.onCameraChange();
    }
    if (this.wantRotate && !this.controls) this.setRotate(true);
  }
  private framingKey = "";
  private wantRotate = false;

  /**
   * Rebuilds the Light paths on show, through the Light where it is now:
   * Around a level ring, Height an arc from the ground to overhead, Distance
   * a line out from the form. Each has arrowheads either side of the bulb.
   */
  private updatePaths(s: Settings) {
    const shown = this.shownPaths;
    const l = s.light;
    const key = JSON.stringify([shown, l.around, l.height, l.distance]);
    if (key === this.pathsKey) return;
    this.pathsKey = key;
    for (const child of this.paths.children) {
      if (child instanceof Line2) child.geometry.dispose();
    }
    this.paths.clear();
    // Arrowheads and dashes keep their size on screen as the view zooms out
    // for a farther Light.
    const k = Math.max(FRAME_DISTANCE, l.distance) / FRAME_DISTANCE;
    this.hiddenPathMaterial.dashSize = 0.14 * k;
    this.hiddenPathMaterial.gapSize = 0.12 * k;
    const gap = ARROW_GAP * k;
    const v = (p: Vec3) => new THREE.Vector3(p[0], p[1], p[2]);
    const at = (change: Partial<Settings["light"]>) =>
      v(lightPosition({ ...l, ...change }));
    const bulb = at({});
    // Each path twice: solid where it can be seen, and faint and dashed
    // where it passes behind the form.
    const line = (points: THREE.Vector3[]) => {
      const geometry = new LineGeometry();
      geometry.setPositions(points.flatMap((p) => [p.x, p.y, p.z]));
      for (const material of [this.pathMaterial, this.hiddenPathMaterial]) {
        const l2 = new Line2(geometry, material);
        l2.computeLineDistances();
        l2.renderOrder = material === this.pathMaterial ? 7 : 6;
        this.paths.add(l2);
      }
    };
    // An arrowhead at `tip`, pointing along `dir`.
    const arrow = (tip: THREE.Vector3, dir: THREE.Vector3) => {
      const cone = new THREE.Mesh(this.arrowGeometry, this.arrowMaterial);
      cone.position.copy(tip);
      cone.scale.setScalar(k);
      cone.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        dir.clone().normalize(),
      );
      cone.renderOrder = 8;
      this.paths.add(cone);
    };
    // Arrowheads either side of the bulb along a path given by a parameter
    // (degrees) from `lo` to `hi`, pointing away from the bulb.
    const arrowsAlong = (
      point: (t: number) => THREE.Vector3,
      t: number,
      radius: number,
      lo: number,
      hi: number,
    ) => {
      const dt = ((gap / Math.max(radius, 0.3)) * 180) / Math.PI;
      for (const sign of [-1, 1]) {
        const tt = t + sign * dt;
        if (tt < lo || tt > hi) continue;
        const p = point(tt);
        arrow(p, point(tt + sign * 0.5).sub(p));
      }
    };

    if (shown.around) {
      const ring: THREE.Vector3[] = [];
      for (let a = 0; a <= 360; a += 3) ring.push(at({ around: a }));
      line(ring);
      const flat = l.distance * Math.cos((l.height * Math.PI) / 180);
      arrowsAlong(
        (a) => at({ around: a }),
        l.around,
        flat,
        -Infinity,
        Infinity,
      );
    }
    if (shown.height) {
      const arc: THREE.Vector3[] = [];
      for (let h = 0; h <= 90; h += 2) arc.push(at({ height: h }));
      line(arc);
      // The arc's own ends, so the arrowheads stay on it.
      const point = (h: number) => at({ height: Math.min(90, Math.max(0, h)) });
      arrowsAlong(point, l.height, l.distance, 0, 90);
    }
    if (shown.distance) {
      const dir = bulb.clone().normalize();
      const end = l.distance + PATH_OVERSHOOT * k;
      line([new THREE.Vector3(), dir.clone().multiplyScalar(end)]);
      arrow(bulb.clone().addScaledVector(dir, -gap), dir.clone().negate());
      arrow(bulb.clone().addScaledVector(dir, gap), dir);
    }
  }

  /**
   * A close-up of the form drawn by the real shaders under the given
   * settings, as a PNG data URL `size` CSS pixels square: a patch `span`
   * world units across, centred on `centre`, seen from the fixed view's
   * direction. Marks are drawn at `marks` times the drawing's size. Renders
   * off-screen at twice the size and scales down, for smooth edges.
   */
  thumbnail(
    settings: Settings,
    size: number,
    centre: Vec3,
    span: number,
    marks = 1,
  ): string {
    const r = this.renderer;
    const scale = 2 * Math.min(window.devicePixelRatio || 1, 2);
    const px = Math.round(size * scale);
    const target = new THREE.WebGLRenderTarget(px, px);
    const cam = this.camera;
    const saved = {
      position: cam.position.clone(),
      quaternion: cam.quaternion.clone(),
      aspect: cam.aspect,
    };
    this.paths.visible = false;
    const look = new THREE.Vector3(...centre);
    const dir = new THREE.Vector3(...fixedCameraPosition())
      .sub(new THREE.Vector3(0, 1.1, 0))
      .normalize();
    const back = span / 2 / Math.tan(((CAMERA_FOV / 2) * Math.PI) / 180);
    cam.position.copy(look).addScaledVector(dir, back);
    cam.lookAt(look);
    cam.aspect = 1;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();

    this.applySettings(settings);
    this.shared.uTechnique.value = TECHNIQUE_INDEX[settings.technique];
    this.shared.uPixelRatio.value = scale * marks;
    this.outlineMaterial.uniforms.uResolution.value.set(px, px);
    this.edgeMaterial.uniforms.uResolution.value.set(px, px);
    this.edgeMaterial.uniforms.uViewOffset.value.set(0, 0);
    r.setRenderTarget(target);
    r.setScissorTest(false);
    r.setViewport(0, 0, px, px);
    r.clear();
    r.render(this.paperScene, cam);
    r.render(this.scene, cam);
    const pixels = new Uint8Array(px * px * 4);
    r.readRenderTargetPixels(target, 0, 0, px, px, pixels);
    r.setRenderTarget(null);
    target.dispose();

    cam.position.copy(saved.position);
    cam.quaternion.copy(saved.quaternion);
    cam.aspect = saved.aspect;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this.paths.visible = true;
    this.redraw();

    // WebGL reads bottom row first; flip it the right way up.
    const full = document.createElement("canvas");
    full.width = full.height = px;
    const image = new ImageData(px, px);
    const row = px * 4;
    for (let y = 0; y < px; y++)
      image.data.set(
        pixels.subarray((px - 1 - y) * row, (px - y) * row),
        y * row,
      );
    full.getContext("2d")!.putImageData(image, 0, 0);
    const out = document.createElement("canvas");
    out.width = out.height = Math.round(size * (scale / 2));
    const ctx = out.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(full, 0, 0, out.width, out.height);
    return out.toDataURL("image/png");
  }

  redraw() {
    const s = this.lastSettings;
    if (!s) return;
    if (this.lastPanels[0]) this.frame(this.lastPanels[0].view);
    this.applySettings(s);
    this.updatePaths(s);
    const r = this.renderer;
    const dpr = r.getPixelRatio();
    r.setScissorTest(false);
    r.clear();
    const canvas = r.domElement;
    r.setViewport(0, 0, canvas.clientWidth, canvas.clientHeight);
    r.render(this.paperScene, this.camera);
    r.setScissorTest(true);
    for (const m of [
      this.pathMaterial,
      this.hiddenPathMaterial,
      this.arrowMaterial,
    ]) {
      m.transparent = this.chrome < 1;
      m.opacity = this.chrome;
    }
    this.scaleUniforms.uChrome.value = this.chrome;
    for (const panel of this.lastPanels) {
      this.shared.uTechnique.value = TECHNIQUE_INDEX[panel.technique];
      const { view } = panel;
      // The drawing fills its cell: the camera is framed on the view, and
      // its frustum widened out to the cell's edges.
      const area = panel.cell ?? view;
      const [x, y, w, h] = this.glRect(area);
      r.setViewport(x, y, w, h);
      r.setScissor(x, y, w, h);
      this.aim(view);
      if (area !== view)
        this.camera.setViewOffset(
          view.width,
          view.height,
          area.x - view.x,
          area.y - view.y,
          area.width,
          area.height,
        );
      this.outlineMaterial.uniforms.uResolution.value.set(w * dpr, h * dpr);
      this.edgeMaterial.uniforms.uResolution.value.set(w * dpr, h * dpr);
      this.edgeMaterial.uniforms.uViewOffset.value.set(x * dpr, y * dpr);
      r.render(this.scene, this.camera);
      this.camera.clearViewOffset();
      if (this.paths.children.length && this.chrome > 0) this.drawPaths(panel);

      if (panel.scale && this.chrome > 0) {
        const [sx, sy, sw, sh] = this.glRect(panel.scale);
        r.setViewport(sx, sy, sw, sh);
        r.setScissor(sx, sy, sw, sh);
        r.clearDepth();
        r.render(this.scaleScene, this.scaleCamera);
      }
    }
  }

  /**
   * Draws the Light paths over a panel's whole cell, seen exactly as the
   * drawing is: the camera's frustum is widened past the view to the cell's
   * edges, so its depth still matches and a path passes behind the form.
   */
  private drawPaths(panel: Panel) {
    const r = this.renderer;
    const canvas = r.domElement;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const { view } = panel;
    this.camera.setViewOffset(
      view.width,
      view.height,
      -view.x,
      -view.y,
      width,
      height,
    );
    r.setViewport(0, 0, width, height);
    const dpr = r.getPixelRatio();
    for (const m of [this.pathMaterial, this.hiddenPathMaterial]) {
      m.resolution.set(width * dpr, height * dpr);
      m.linewidth = PATH_WIDTH * dpr;
    }
    const [x, y, w, h] = this.glRect(panel.cell ?? view);
    r.setScissor(x, y, w, h);
    r.render(this.pathScene, this.camera);
    this.camera.clearViewOffset();
    const [vx, vy, vw, vh] = this.glRect(view);
    r.setViewport(vx, vy, vw, vh);
  }

  /** Where a world point lands, in CSS pixels from the canvas's top-left. */
  project(point: Vec3, view: Rect): { x: number; y: number; behind: boolean } {
    this.aim(view);
    const v = new THREE.Vector3(...point).project(this.camera);
    return {
      x: view.x + ((v.x + 1) / 2) * view.width,
      y: view.y + ((1 - v.y) / 2) * view.height,
      behind: v.z > 1,
    };
  }

  /** A ray from the eye through a CSS pixel inside a panel. */
  ray(x: number, y: number, view: Rect): { origin: Vec3; direction: Vec3 } {
    this.aim(view);
    const ndc = new THREE.Vector2(
      ((x - view.x) / view.width) * 2 - 1,
      -(((y - view.y) / view.height) * 2 - 1),
    );
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, this.camera);
    const o = rc.ray.origin;
    const d = rc.ray.direction;
    return { origin: [o.x, o.y, o.z], direction: [d.x, d.y, d.z] };
  }

  /** Is a world point hidden behind the form, seen from the eye? */
  hiddenByForm(point: Vec3): boolean {
    if (!this.current) return false;
    const target = new THREE.Vector3(...point);
    const origin = this.camera.position.clone();
    const dir = target.clone().sub(origin);
    const dist = dir.length();
    const rc = new THREE.Raycaster(origin, dir.normalize(), 0, dist - 0.02);
    return rc.intersectObject(this.current.body, false).length > 0;
  }

  dispose() {
    this.controls?.dispose();
    this.pathsKey = "";
    this.shownPaths = NO_PATHS;
    for (const child of this.paths.children)
      if (child instanceof Line2) child.geometry.dispose();
    this.arrowGeometry.dispose();
    this.arrowMaterial.dispose();
    this.pathMaterial.dispose();
    this.hiddenPathMaterial.dispose();
    for (const p of this.parts.values()) {
      p.mesh.geometry.dispose();
      p.edges?.geometry.dispose();
    }
    this.renderer.dispose();
  }
}
