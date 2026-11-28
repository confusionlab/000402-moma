import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildStillLife, buildEdges, sampleSurfaces, type SceneObject } from './scene';
import * as S from './shaders';
import { PENCIL_PALETTE, type CameraPose, type Params, type TechniqueId } from '../techniques';

// Every shader here works on display-referred sRGB values, so hex colours must not be
// converted to linear when THREE.Color parses them.
THREE.ColorManagement.enabled = false;

export interface ViewConfig {
  stack: TechniqueId[];
  debug: number;
}

export interface ViewSpec {
  el: HTMLElement;
  /** Left side (or the whole view when there's no split). */
  a: ViewConfig;
  /** Optional right side for split comparisons. */
  b?: ViewConfig;
  split?: number;
}

const POSES: Record<CameraPose, { pos: [number, number, number]; target: [number, number, number] }> = {
  default: { pos: [4.25, 3.15, 5.4], target: [-0.2, 0.32, 0.3] },
  close: { pos: [1.55, 1.15, 2.05], target: [0.35, 0.42, 0.45] },
  books: { pos: [-3.1, 1.75, 2.55], target: [-1.5, 0.25, 0.35] },
  appleTop: { pos: [1.2, 1.45, 1.05], target: [0.85, 0.38, 0.55] },
  grazing: { pos: [4.9, 0.32, 4.1], target: [0, 0.3, 0.1] },
  far: { pos: [9.5, 6.8, 12], target: [0, 0.3, 0.2] },
  teapot: { pos: [0.95, 1.25, 1.35], target: [-0.05, 0.5, -0.45] },
};

const PAPER = new THREE.Color('#f4efe3');
const GRAPHITE = new THREE.Color('#38373d');
const LINE = new THREE.Color('#2b2a30');

function srgbToOklab(hex: string) {
  const c = new THREE.Color(hex);
  const lin = [c.r, c.g, c.b].map((v) => Math.pow(v, 2.2));
  const [r, g, b] = lin;
  let l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  let m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  let s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  l = Math.cbrt(l); m = Math.cbrt(m); s = Math.cbrt(s);
  return new THREE.Vector3(
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  );
}

type U = Record<string, THREE.IUniform>;

export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(32, 1, 0.05, 200);
  private controls?: OrbitControls;
  private controlTarget = new THREE.Vector3(...POSES.default.target);

  private views = new Map<string, ViewSpec>();
  private params: Params = {};
  private dpr = Math.min(window.devicePixelRatio || 1, 2);
  private raf = 0;
  private lastT = performance.now();
  private elapsed = 0;
  private autoOrbit = false;
  private tween?: { from: THREE.Vector3; fromT: THREE.Vector3; to: THREE.Vector3; toT: THREE.Vector3; t0: number; dur: number };

  // scenes
  private objectsScene = new THREE.Scene();
  private hullScene = new THREE.Scene();
  private edgeScene = new THREE.Scene();
  private particleScene = new THREE.Scene();
  private quadScene = new THREE.Scene();
  private gradScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  // targets
  private gbuf: THREE.WebGLRenderTarget;
  private linesRT: THREE.WebGLRenderTarget;
  private strokesRT: THREE.WebGLRenderTarget;
  private gradRT: THREE.WebGLRenderTarget;
  private shadowRT: THREE.WebGLRenderTarget;
  private shadowCam = new THREE.OrthographicCamera(-4.5, 4.5, 4.5, -4.5, 0.1, 30);
  private shadowDirty = true;
  private size = new THREE.Vector2(0, 0);

  private U: U;
  private depthMat: THREE.ShaderMaterial;
  private hullMat: THREE.ShaderMaterial;
  private edgeMat: THREE.ShaderMaterial;
  private particleMat: THREE.ShaderMaterial;
  private compositeMat: THREE.ShaderMaterial;
  private gradMat: THREE.ShaderMaterial;
  private particleGeo?: THREE.InstancedBufferGeometry;
  private particleCount = 0;
  private builtDetail: 'high' | 'low' | null = null;

  // Breslav-style 2D pattern anchoring
  private anchorPts: THREE.Vector3[] = [];
  private anchorNormals: THREE.Vector3[] = [];
  private anchorPrev: (THREE.Vector2 | null)[] = [];
  private anchorM = new THREE.Matrix3();

  /** Render on demand: the scene is static, so only redraw when something changed. */
  private dirty = true;
  private rectSig = '';
  private lastBoilSeed = -1;

  onFrame?: (fps: number) => void;
  private fpsAcc = { n: 0, t: 0 };

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.renderer.autoClear = false;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // shaders already output display values

    this.gbuf = new THREE.WebGLRenderTarget(4, 4, {
      count: 3, type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true,
    });
    this.linesRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.UnsignedByteType, depthBuffer: false });
    this.strokesRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.UnsignedByteType, depthBuffer: false });
    this.gradRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
    this.shadowRT = new THREE.WebGLRenderTarget(2048, 2048, { depthBuffer: true });
    this.shadowRT.depthTexture = new THREE.DepthTexture(2048, 2048);

    const paletteRGB = PENCIL_PALETTE.map((h) => new THREE.Color(h));
    const paletteLab = PENCIL_PALETTE.map(srgbToOklab);

    this.U = {
      uRes: { value: new THREE.Vector2(1, 1) },
      uPxScale: { value: this.dpr },
      uTime: { value: 0 },
      uSeed: { value: 0 },
      uDebug: { value: 0 },
      uG0: { value: this.gbuf.textures[0] },
      uG1: { value: this.gbuf.textures[1] },
      uG2: { value: this.gbuf.textures[2] },
      uLines: { value: this.linesRT.texture },
      uStrokes: { value: this.strokesRT.texture },
      uGrad: { value: this.gradRT.texture },
      uShadowMap: { value: this.shadowRT.depthTexture },
      uShadowMatrix: { value: new THREE.Matrix4() },
      uShadowTexel: { value: new THREE.Vector2(1 / 2048, 1 / 2048) },
      uLightDir: { value: new THREE.Vector3(0, 1, 0) },
      uPaper: { value: PAPER },
      uGraphite: { value: GRAPHITE },
      uLineColor: { value: LINE },
      uAnchor: { value: new THREE.Matrix3() },
      // shading
      uToon: { value: 0 }, uToonBands: { value: 3 }, uToonSoft: { value: 0.04 }, uAmbient: { value: 0.22 },
      uGooch: { value: 0 }, uGoochA: { value: 0.45 }, uGoochB: { value: 0.85 }, uGoochK: { value: 0.45 },
      uCool: { value: new THREE.Color('#2e3f9c') }, uWarm: { value: new THREE.Color('#b59a3c') },
      uPalette: { value: 0 }, uPaletteSize: { value: 24 }, uPaletteRGB: { value: paletteRGB }, uPaletteLab: { value: paletteLab },
      uShadingOn: { value: 0 },
      // technique flags
      uHull: { value: 0 }, uSobel: { value: 0 }, uGeom: { value: 0 }, uSHatch: { value: 0 }, uOHatch: { value: 0 },
      uLu: { value: 0 }, uParticles: { value: 0 }, uGrain: { value: 0 }, uWobble: { value: 0 }, uVignette: { value: 0 },
      // technique params
      uHullWidth: { value: 0.018 }, uHullScreen: { value: 1 }, uHullSmooth: { value: 1 },
      uSobelWidth: { value: 1 }, uSobelDepth: { value: 0.12 }, uSobelNormal: { value: 0.45 }, uSobelId: { value: 1 },
      uGeomWidth: { value: 1.8 }, uCreaseCos: { value: Math.cos((40 * Math.PI) / 180) }, uGeomSil: { value: 1 },
      uOvershoot: { value: 0.15 }, uJitter: { value: 0.15 }, uTaper: { value: 0 },
      uShSpacing: { value: 6 }, uShAngle: { value: 40 }, uShAnchor: { value: 0 },
      uOhDensity: { value: 48 }, uOhMapping: { value: 0 }, uOhMip: { value: 1 },
      uLuLen: { value: 12 }, uLuStrength: { value: 1.4 }, uLuTone: { value: 1 },
      uPtSize: { value: 1 }, uPtScreen: { value: 0 }, uPtOrient: { value: 1 }, uPtCount: { value: 0 },
      uGrainScale: { value: 1.2 }, uGrainStrength: { value: 0.85 },
      uWobbleAmp: { value: 2.2 }, uWobbleFreq: { value: 1 },
      uVigRadius: { value: 0.95 }, uVigRough: { value: 0.6 },
      uUnderFill: { value: 0.35 }, uLineOpacity: { value: 0.9 }, uHatchOpacity: { value: 0.85 },
    };

    const mat = (vertexShader: string, fragmentShader: string, extra: Partial<THREE.ShaderMaterialParameters> = {}) =>
      new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms: this.U, ...extra });

    this.depthMat = mat(S.depthVert, S.depthFrag);
    const maxBlend = { transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor };
    this.hullMat = mat(S.hullVert, S.hullFrag, { side: THREE.BackSide, ...maxBlend });
    this.edgeMat = mat(S.edgeVert, S.edgeFrag, { side: THREE.DoubleSide, ...maxBlend });
    this.particleMat = mat(S.particleVert, S.particleFrag, {
      side: THREE.DoubleSide, transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    this.compositeMat = mat(S.quadVert, S.compositeFrag, { depthTest: false, depthWrite: false });
    this.gradMat = mat(S.quadVert, S.gradFrag, { depthTest: false, depthWrite: false });

    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compositeMat);
    quad.frustumCulled = false;
    this.quadScene.add(quad);
    const gquad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.gradMat);
    gquad.frustumCulled = false;
    this.gradScene.add(gquad);

    this.camera.position.set(...POSES.default.pos);
    this.camera.lookAt(this.controlTarget);
  }

  // ------------------------------------------------------------------ public API
  start() {
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.frame();
    };
    loop();
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.controls?.dispose();
    this.renderer.dispose();
  }

  setControlElement(el: HTMLElement | null) {
    this.controls?.dispose();
    this.controls = undefined;
    if (!el) return;
    const c = new OrbitControls(this.camera, el);
    c.target.copy(this.controlTarget);
    c.enableDamping = true;
    c.dampingFactor = 0.08;
    c.minDistance = 0.6;
    c.maxDistance = 25;
    c.maxPolarAngle = Math.PI * 0.495;
    c.autoRotate = this.autoOrbit;
    c.autoRotateSpeed = 1.6;
    c.addEventListener('start', () => (this.tween = undefined));
    c.addEventListener('change', () => (this.dirty = true));
    c.update();
    this.controls = c;
  }

  setView(id: string, spec: ViewSpec | null) {
    if (spec) this.views.set(id, spec);
    else this.views.delete(id);
    this.dirty = true;
  }

  setParams(p: Params) {
    this.params = p;
    this.shadowDirty = true;
    this.dirty = true;
  }

  setAutoOrbit(on: boolean) {
    this.autoOrbit = on;
    if (this.controls) this.controls.autoRotate = on;
  }

  setPixelRatio(r: number) {
    this.dpr = r;
    this.renderer.setPixelRatio(r);
    this.U.uPxScale.value = r;
    this.dirty = true;
  }

  goTo(pose: CameraPose, instant = false) {
    const p = POSES[pose];
    const to = new THREE.Vector3(...p.pos);
    const toT = new THREE.Vector3(...p.target);
    if (instant) {
      this.camera.position.copy(to);
      this.controlTarget.copy(toT);
      this.controls?.target.copy(toT);
      this.camera.lookAt(toT);
      return;
    }
    this.tween = { from: this.camera.position.clone(), fromT: (this.controls?.target ?? this.controlTarget).clone(), to, toT, t0: performance.now(), dur: 700 };
  }

  resetAnchor() {
    this.anchorM.identity();
    (this.U.uAnchor.value as THREE.Matrix3).identity();
    this.anchorPrev = [];
    this.dirty = true;
  }

  // ------------------------------------------------------------------ scene
  private buildScene(detail: 'high' | 'low') {
    for (const s of [this.objectsScene, this.hullScene, this.edgeScene, this.particleScene]) {
      for (const c of [...s.children]) {
        s.remove(c);
        const m = c as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material && m.material !== this.hullMat && m.material !== this.edgeMat && m.material !== this.particleMat) (m.material as THREE.Material).dispose();
      }
    }
    const objs = buildStillLife(detail);
    for (const o of objs) {
      const uniforms: U = {
        ...this.U,
        uAlbedo: { value: o.albedo }, uAlbedo2: { value: o.albedo2 }, uObjectId: { value: o.id },
        uPattern: { value: o.pattern }, uUvScale: { value: o.uvScale },
      };
      const m = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, vertexShader: S.gbufferVert, fragmentShader: S.gbufferFrag, uniforms,
        side: o.name === 'napkin' ? THREE.DoubleSide : THREE.FrontSide,
      });
      const mesh = new THREE.Mesh(o.geometry, m);
      this.objectsScene.add(mesh);
      if (o.hull) this.hullScene.add(new THREE.Mesh(o.geometry, this.hullMat));
    }
    this.buildEdgeMesh(objs);
    this.buildParticles(objs);
    this.builtDetail = detail;
    this.shadowDirty = true;
    this.resetAnchor();
  }

  private buildEdgeMesh(objs: SceneObject[]) {
    const parts = objs.map((o) => buildEdges(o.geometry));
    const total = parts.reduce((s, p) => s + p.count, 0);
    const A = new Float32Array(total * 3), B = new Float32Array(total * 3), N1 = new Float32Array(total * 3), N2 = new Float32Array(total * 3), I = new Float32Array(total * 2);
    let off = 0;
    for (const p of parts) {
      A.set(p.A, off * 3); B.set(p.B, off * 3); N1.set(p.N1, off * 3); N2.set(p.N2, off * 3); I.set(p.info, off * 2);
      off += p.count;
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('iA', new THREE.InstancedBufferAttribute(A, 3));
    g.setAttribute('iB', new THREE.InstancedBufferAttribute(B, 3));
    g.setAttribute('iN1', new THREE.InstancedBufferAttribute(N1, 3));
    g.setAttribute('iN2', new THREE.InstancedBufferAttribute(N2, 3));
    g.setAttribute('iInfo', new THREE.InstancedBufferAttribute(I, 2));
    g.instanceCount = total;
    const mesh = new THREE.Mesh(g, this.edgeMat);
    mesh.frustumCulled = false;
    this.edgeScene.add(mesh);
  }

  private buildParticles(objs: SceneObject[]) {
    const N = 60000;
    const s = sampleSurfaces(objs, N);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('iPos', new THREE.InstancedBufferAttribute(s.P, 3));
    g.setAttribute('iNormal', new THREE.InstancedBufferAttribute(s.N, 3));
    g.setAttribute('iAlbedo', new THREE.InstancedBufferAttribute(s.Col, 3));
    g.setAttribute('iRand', new THREE.InstancedBufferAttribute(s.Rnd, 1));
    g.instanceCount = N;
    const mesh = new THREE.Mesh(g, this.particleMat);
    mesh.frustumCulled = false;
    this.particleScene.add(mesh);
    this.particleGeo = g;
    this.particleCount = N;

    this.anchorPts = [];
    this.anchorNormals = [];
    for (let i = 0; i < N && this.anchorPts.length < 220; i++) {
      if (s.isGround[i]) continue;
      this.anchorPts.push(new THREE.Vector3(s.P[i * 3], s.P[i * 3 + 1], s.P[i * 3 + 2]));
      this.anchorNormals.push(new THREE.Vector3(s.N[i * 3], s.N[i * 3 + 1], s.N[i * 3 + 2]));
    }
  }

  // ------------------------------------------------------------------ per frame
  private applyParams() {
    const p = this.params;
    const U = this.U;
    const n = (k: string, d = 0) => (typeof p[k] === 'number' ? (p[k] as number) : p[k] === true ? 1 : p[k] === false ? 0 : d);
    const az = (n('lightAz', 215) * Math.PI) / 180, el = (n('lightEl', 42) * Math.PI) / 180;
    const ld = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
    if (!ld.equals(U.uLightDir.value)) this.shadowDirty = true;
    U.uLightDir.value.copy(ld);
    U.uAmbient.value = n('ambient');
    U.uToonBands.value = n('toonBands'); U.uToonSoft.value = n('toonSoft');
    U.uGoochA.value = n('goochA'); U.uGoochB.value = n('goochB'); U.uGoochK.value = n('goochK');
    U.uPaletteSize.value = Math.round(n('paletteSize'));
    U.uHullWidth.value = n('hullWidth'); U.uHullScreen.value = n('hullScreen'); U.uHullSmooth.value = n('hullSmooth');
    U.uSobelWidth.value = n('sobelWidth'); U.uSobelDepth.value = n('sobelDepth'); U.uSobelNormal.value = n('sobelNormal'); U.uSobelId.value = n('sobelId');
    U.uGeomWidth.value = n('geomWidth'); U.uCreaseCos.value = Math.cos((n('geomCrease') * Math.PI) / 180); U.uGeomSil.value = n('geomSil');
    U.uOvershoot.value = n('geomOvershoot'); U.uJitter.value = n('geomJitter'); U.uTaper.value = n('geomTaper');
    U.uShSpacing.value = n('shSpacing'); U.uShAngle.value = n('shAngle'); U.uShAnchor.value = n('shAnchor');
    U.uOhDensity.value = n('ohDensity'); U.uOhMapping.value = n('ohMapping'); U.uOhMip.value = n('ohMip');
    U.uLuLen.value = n('luLen'); U.uLuStrength.value = n('luStrength'); U.uLuTone.value = n('luTone');
    U.uPtSize.value = n('ptSize'); U.uPtScreen.value = n('ptScreen'); U.uPtOrient.value = n('ptOrient');
    U.uPtCount.value = Math.floor(n('ptDensity') * this.particleCount);
    U.uGrainScale.value = n('grainScale'); U.uGrainStrength.value = n('grainStrength');
    U.uWobbleAmp.value = n('wobbleAmp'); U.uWobbleFreq.value = n('wobbleFreq');
    U.uVigRadius.value = n('vigRadius'); U.uVigRough.value = n('vigRough');
    U.uUnderFill.value = n('underFill'); U.uLineOpacity.value = n('lineOpacity'); U.uHatchOpacity.value = n('hatchOpacity');
    if (this.particleGeo) this.particleGeo.instanceCount = Math.max(1, U.uPtCount.value);

    const detail = p.lowPoly ? 'low' : 'high';
    if (detail !== this.builtDetail) this.buildScene(detail);
  }

  private applyConfig(cfg: ViewConfig, time: number) {
    const on = new Set(cfg.stack);
    const U = this.U;
    const f = (id: TechniqueId) => (on.has(id) ? 1 : 0);
    U.uToon.value = f('toon');
    U.uGooch.value = f('gooch');
    U.uPalette.value = f('palette');
    U.uShadingOn.value = on.has('lambert') || on.has('toon') || on.has('gooch') || on.has('palette') ? 1 : 0;
    U.uHull.value = f('hull'); U.uSobel.value = f('sobel'); U.uGeom.value = f('geom');
    U.uSHatch.value = f('screenHatch'); U.uOHatch.value = f('objectHatch'); U.uLu.value = f('lu');
    U.uParticles.value = f('particles'); U.uGrain.value = f('grain'); U.uWobble.value = f('wobble'); U.uVignette.value = f('vignette');
    const fps = (this.params.boilFps as number) || 8;
    U.uSeed.value = on.has('boil') ? Math.floor(time * fps) % 997 : 0;
    U.uDebug.value = cfg.debug;
  }

  private updateShadow() {
    if (!this.shadowDirty) return;
    this.shadowDirty = false;
    const ld = this.U.uLightDir.value as THREE.Vector3;
    this.shadowCam.position.copy(ld).multiplyScalar(12);
    this.shadowCam.lookAt(0, 0, 0);
    this.shadowCam.updateMatrixWorld();
    this.shadowCam.updateProjectionMatrix();
    (this.U.uShadowMatrix.value as THREE.Matrix4).multiplyMatrices(this.shadowCam.projectionMatrix, this.shadowCam.matrixWorldInverse);
    this.objectsScene.overrideMaterial = this.depthMat;
    this.renderer.setRenderTarget(this.shadowRT);
    this.renderer.setClearColor(0xffffff, 1);
    this.renderer.clear();
    this.renderer.render(this.objectsScene, this.shadowCam);
    this.objectsScene.overrideMaterial = null;
  }

  /** Fits a 2D similarity transform from last frame's projected anchor points to this frame's (Breslav et al. 2007). */
  private updateAnchor() {
    if (!this.anchorPts.length) return;
    const cam = this.camera;
    const aspect = cam.aspect;
    cam.aspect = 1;
    cam.updateProjectionMatrix();
    const camPos = cam.position;
    const cur: (THREE.Vector2 | null)[] = this.anchorPts.map((p, i) => {
      const toCam = camPos.clone().sub(p);
      if (toCam.dot(this.anchorNormals[i]) <= 0) return null;
      const v = p.clone().project(cam);
      if (Math.abs(v.x) > 1.5 || Math.abs(v.y) > 1.5) return null;
      return new THREE.Vector2(v.x, v.y);
    });
    cam.aspect = aspect;
    cam.updateProjectionMatrix();
    const prev = this.anchorPrev;
    this.anchorPrev = cur;
    if (prev.length !== cur.length) return;
    const pairs: [THREE.Vector2, THREE.Vector2][] = [];
    for (let i = 0; i < cur.length; i++) if (cur[i] && prev[i]) pairs.push([prev[i]!, cur[i]!]);
    if (pairs.length < 6) return;
    const ma = new THREE.Vector2(), mb = new THREE.Vector2();
    for (const [a, b] of pairs) { ma.add(a); mb.add(b); }
    ma.divideScalar(pairs.length); mb.divideScalar(pairs.length);
    let sa = 0, sb = 0, s2 = 0;
    for (const [a, b] of pairs) {
      const ax = a.x - ma.x, ay = a.y - ma.y, bx = b.x - mb.x, by = b.y - mb.y;
      sa += ax * bx + ay * by;
      sb += ax * by - ay * bx;
      s2 += ax * ax + ay * ay;
    }
    if (s2 < 1e-9) return;
    const c = sa / s2, s = sb / s2;
    if (Math.abs(c - 1) < 1e-7 && Math.abs(s) < 1e-7 && ma.distanceToSquared(mb) < 1e-12) return;
    const tx = mb.x - (c * ma.x - s * ma.y);
    const ty = mb.y - (s * ma.x + c * ma.y);
    const step = new THREE.Matrix3().set(c, -s, tx, s, c, ty, 0, 0, 1);
    this.anchorM.premultiply(step);
    (this.U.uAnchor.value as THREE.Matrix3).copy(this.anchorM).invert();
  }

  private ensureSize(w: number, h: number) {
    if (this.size.x === w && this.size.y === h) return;
    this.size.set(w, h);
    this.gbuf.setSize(w, h);
    this.linesRT.setSize(w, h);
    this.strokesRT.setSize(w, h);
    this.gradRT.setSize(w, h);
  }

  private renderConfig(cfg: ViewConfig, pw: number, ph: number, time: number) {
    const r = this.renderer;
    this.applyConfig(cfg, time);
    this.ensureSize(pw, ph);
    (this.U.uRes.value as THREE.Vector2).set(pw, ph);
    const on = new Set(cfg.stack);

    r.setRenderTarget(this.gbuf);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(this.objectsScene, this.camera);

    r.setRenderTarget(this.linesRT);
    r.setClearColor(0x000000, 0);
    r.clear();
    if (on.has('hull') || cfg.debug === 9) r.render(this.hullScene, this.camera);
    if (on.has('geom') || cfg.debug === 9) r.render(this.edgeScene, this.camera);

    r.setRenderTarget(this.strokesRT);
    r.clear();
    if (on.has('particles') || cfg.debug === 10) r.render(this.particleScene, this.camera);

    if (on.has('lu') || cfg.debug === 11 || cfg.debug === 12 || cfg.debug === 13) {
      r.setRenderTarget(this.gradRT);
      r.render(this.gradScene, this.quadCam);
    }
  }

  private composite(x: number, y: number, w: number, h: number, sx: number, sw: number) {
    const r = this.renderer;
    r.setRenderTarget(null);
    r.setViewport(x, y, w, h);
    r.setScissor(sx, y, sw, h);
    r.setScissorTest(true);
    r.render(this.quadScene, this.quadCam);
    r.setScissorTest(false);
  }

  private frame() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastT) / 1000);
    this.lastT = now;
    this.elapsed += dt;
    const time = this.elapsed;
    this.fpsAcc.t += dt;
    if (this.fpsAcc.t > 0.5) { this.onFrame?.(this.fpsAcc.n / this.fpsAcc.t); this.fpsAcc = { n: 0, t: 0 }; }

    // canvas size
    const cw = this.canvas.clientWidth, ch = this.canvas.clientHeight;
    const target = new THREE.Vector2();
    this.renderer.getSize(target);
    if (target.x !== cw || target.y !== ch) { this.renderer.setSize(cw, ch, false); this.dirty = true; }

    if (this.tween) {
      const k = Math.min(1, (performance.now() - this.tween.t0) / this.tween.dur);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      this.camera.position.lerpVectors(this.tween.from, this.tween.to, e);
      const t = new THREE.Vector3().lerpVectors(this.tween.fromT, this.tween.toT, e);
      this.controlTarget.copy(t);
      if (this.controls) this.controls.target.copy(t);
      this.camera.lookAt(t);
      if (k >= 1) this.tween = undefined;
      this.dirty = true;
    }
    if (this.controls) {
      this.controls.update(dt);
      this.controlTarget.copy(this.controls.target);
    }

    // layout changes (scrolling, resizing panels) also need a redraw
    let sig = '';
    let boil = false;
    for (const spec of this.views.values()) {
      const r = spec.el.getBoundingClientRect();
      sig += `${r.left | 0},${r.top | 0},${r.width | 0},${r.height | 0};`;
      if (spec.a.stack.includes('boil') || spec.b?.stack.includes('boil')) boil = true;
    }
    if (sig !== this.rectSig) { this.rectSig = sig; this.dirty = true; }
    if (this.autoOrbit) this.dirty = true;
    // boiling views only need a redraw when their seed ticks over
    const boilSeed = Math.floor(time * (((this.params.boilFps as number) || 8)));
    const boilTick = boil && boilSeed !== this.lastBoilSeed;
    this.lastBoilSeed = boilSeed;
    if (!this.dirty && !boilTick) return;
    const onlyBoil = !this.dirty;
    this.dirty = false;
    this.fpsAcc.n++;

    this.applyParams();
    this.U.uTime.value = time;
    this.camera.updateMatrixWorld();
    this.updateAnchor();
    this.updateShadow();

    const r = this.renderer;
    r.setRenderTarget(null);
    r.setScissorTest(false);
    r.setViewport(0, 0, cw, ch);
    r.setClearColor(0x000000, 0);
    if (!onlyBoil) r.clear();

    const crect = this.canvas.getBoundingClientRect();
    for (const spec of this.views.values()) {
      if (onlyBoil && !spec.a.stack.includes('boil') && !spec.b?.stack.includes('boil')) continue;
      const rect = spec.el.getBoundingClientRect();
      const w = rect.width, h = rect.height;
      if (w < 2 || h < 2) continue;
      if (rect.bottom < crect.top || rect.top > crect.bottom || rect.right < crect.left || rect.left > crect.right) continue;
      const x = rect.left - crect.left;
      const y = crect.bottom - rect.bottom;
      const pw = Math.max(1, Math.round(w * this.dpr)), ph = Math.max(1, Math.round(h * this.dpr));
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();

      if (spec.b) {
        const split = Math.min(1, Math.max(0, spec.split ?? 0.5));
        const sw = Math.round(w * split);
        this.renderConfig(spec.a, pw, ph, time);
        this.composite(x, y, w, h, x, sw);
        this.renderConfig(spec.b, pw, ph, time);
        this.composite(x, y, w, h, x + sw, w - sw);
      } else {
        this.renderConfig(spec.a, pw, ph, time);
        this.composite(x, y, w, h, x, w);
      }
    }
  }
}
