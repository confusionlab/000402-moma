import * as THREE from 'three';
import { TeapotGeometry } from 'three/examples/jsm/geometries/TeapotGeometry.js';

// A small still life: classic drawing-class subject matter, chosen so that every technique
// has something to get right or wrong:
//   - books: flat-shaded hard creases (corner gaps for the inverted hull, crease lines)
//   - fruit: smooth closed surfaces (silhouettes, UV poles)
//   - teapot: concavities, thin spout/handle, self-occlusion
//   - napkin: open, double-sided mesh with soft folds and a texture pattern
//   - cup: a light-valued object that relies on lines more than tone
//   - ground disc: big receiver with grazing angles

export interface SceneObject {
  name: string;
  geometry: THREE.BufferGeometry; // world-space, with position/normal/uv/smoothNormal
  albedo: THREE.Color;
  albedo2: THREE.Color;
  pattern: number; // 0 none, 1 stripes, 2 streaks
  id: number;
  uvScale: number;
  hull: boolean;
  isGround: boolean;
  particleWeight: number;
}

function place(g: THREE.BufferGeometry, pos: [number, number, number], rotY = 0, scale?: [number, number, number]) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
  const s = scale ? new THREE.Vector3(...scale) : new THREE.Vector3(1, 1, 1);
  m.compose(new THREE.Vector3(...pos), q, s);
  g.applyMatrix4(m);
  if (scale) g.computeVertexNormals();
  return g;
}

function lathe(profile: [number, number][], segs: number) {
  return new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), segs);
}

function appleProfile(R: number, n: number): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const phi = (i / n) * Math.PI; // 0 = bottom pole, PI = top pole
    const s = Math.sin(phi);
    let x = R * s * (1 + 0.1 * Math.sin(phi * 0.9));
    let y = R * (1 - Math.cos(phi)) * 0.88;
    const top = Math.exp(-Math.pow((Math.PI - phi) / 0.32, 2));
    const bot = Math.exp(-Math.pow(phi / 0.3, 2));
    y -= R * 0.22 * top;
    y += R * 0.1 * bot;
    if (i === 0 || i === n) x = 0;
    pts.push([Math.max(x, 0), y]);
  }
  return pts;
}

function pearProfile(n: number): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const y = t * 0.78;
    const bulb = 0.27 * Math.sqrt(Math.max(0, Math.sin(Math.min(t / 0.62, 1) * Math.PI)));
    const neck = 0.12 * Math.sqrt(Math.max(0, Math.sin(((t - 0.35) / 0.65) * Math.PI)));
    let x = t < 0.5 ? bulb : Math.max(neck, bulb * (1 - (t - 0.5) * 2));
    if (t > 0.35) x = Math.max(x, neck);
    if (i === 0 || i === n) x = 0;
    pts.push([x, y]);
  }
  return pts;
}

function smooth(e0: number, e1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function napkin(seg: number) {
  const g = new THREE.PlaneGeometry(1.7, 1.7, seg, seg);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const fold = Math.exp(-Math.pow((x + z * 0.4 - 0.35) / 0.12, 2)) * 0.07;
    const ripple = 0.018 * Math.sin(x * 6.5 + z * 2.0) * smooth(0.85, 0.4, Math.abs(z));
    const edge = 0.05 * Math.max(0, Math.abs(z) - 0.55) * (0.5 + 0.5 * Math.sin(x * 9));
    p.setY(i, 0.012 + fold + Math.max(0, ripple) + edge);
  }
  g.computeVertexNormals();
  return g;
}

/** Adds a `smoothNormal` attribute: area-weighted face normals averaged over coincident positions. */
export function addSmoothNormals(g: THREE.BufferGeometry) {
  const { ids } = weldIds(g);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const acc = new Map<number, THREE.Vector3>();
  forEachTriangle(g, (a, b, c) => {
    const va = new THREE.Vector3().fromBufferAttribute(pos, a);
    const vb = new THREE.Vector3().fromBufferAttribute(pos, b);
    const vc = new THREE.Vector3().fromBufferAttribute(pos, c);
    const n = new THREE.Vector3().subVectors(vb, va).cross(new THREE.Vector3().subVectors(vc, va));
    for (const v of [a, b, c]) {
      const id = ids[v];
      if (!acc.has(id)) acc.set(id, new THREE.Vector3());
      acc.get(id)!.add(n);
    }
  });
  const arr = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const n = acc.get(ids[i]) ?? new THREE.Vector3(0, 1, 0);
    const l = n.length() || 1;
    arr[i * 3] = n.x / l; arr[i * 3 + 1] = n.y / l; arr[i * 3 + 2] = n.z / l;
  }
  g.setAttribute('smoothNormal', new THREE.BufferAttribute(arr, 3));
}

export function forEachTriangle(g: THREE.BufferGeometry, fn: (a: number, b: number, c: number) => void) {
  const idx = g.index;
  const n = idx ? idx.count : g.attributes.position.count;
  for (let i = 0; i < n; i += 3) {
    if (idx) fn(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2));
    else fn(i, i + 1, i + 2);
  }
}

/** Maps every vertex to a welded id by quantised position. */
export function weldIds(g: THREE.BufferGeometry) {
  const pos = g.attributes.position as THREE.BufferAttribute;
  const map = new Map<string, number>();
  const ids = new Int32Array(pos.count);
  const points: THREE.Vector3[] = [];
  const q = 1e4;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const key = `${Math.round(x * q)}_${Math.round(y * q)}_${Math.round(z * q)}`;
    let id = map.get(key);
    if (id === undefined) {
      id = points.length;
      map.set(key, id);
      points.push(new THREE.Vector3(x, y, z));
    }
    ids[i] = id;
  }
  return { ids, points };
}

export function buildStillLife(detail: 'high' | 'low'): SceneObject[] {
  const hi = detail === 'high';
  const objs: SceneObject[] = [];
  let id = 1;
  const add = (o: Omit<SceneObject, 'id'>) => {
    addSmoothNormals(o.geometry);
    objs.push({ ...o, id: id++ });
  };
  const C = (h: string) => new THREE.Color(h);

  // ground
  const ground = new THREE.CircleGeometry(4.2, hi ? 96 : 24);
  ground.rotateX(-Math.PI / 2);
  add({ name: 'table', geometry: ground, albedo: C('#d9cbb0'), albedo2: C('#d9cbb0'), pattern: 0, uvScale: 8, hull: false, isGround: true, particleWeight: 0.12 });

  // napkin
  add({ name: 'napkin', geometry: place(napkin(hi ? 56 : 12), [1.05, 0, 0.6], 0.45), albedo: C('#f1ede2'), albedo2: C('#4f7fbf'), pattern: 1, uvScale: 1.6, hull: true, isGround: false, particleWeight: 0.6 });

  // teapot
  const tp = new TeapotGeometry(1, hi ? 10 : 3, true, true, true, true, true);
  tp.computeBoundingBox();
  const bb = tp.boundingBox!;
  const s = 1.05 / (bb.max.y - bb.min.y);
  tp.translate(0, -bb.min.y, 0);
  tp.scale(s, s, s);
  add({ name: 'teapot', geometry: place(tp, [-0.05, 0, -0.45], -0.6), albedo: C('#2f8189'), albedo2: C('#2f8189'), pattern: 0, uvScale: 2.2, hull: true, isGround: false, particleWeight: 1 });

  // books (flat shaded boxes)
  add({ name: 'book 1', geometry: place(new THREE.BoxGeometry(1.5, 0.22, 1.05), [-1.55, 0.11, 0.35], 0.28), albedo: C('#a8352f'), albedo2: C('#a8352f'), pattern: 0, uvScale: 1.5, hull: true, isGround: false, particleWeight: 1 });
  add({ name: 'book 2', geometry: place(new THREE.BoxGeometry(1.3, 0.19, 0.95), [-1.5, 0.315, 0.38], 0.05), albedo: C('#d39b35'), albedo2: C('#d39b35'), pattern: 0, uvScale: 1.3, hull: true, isGround: false, particleWeight: 1 });

  // cup on the books
  const cup = lathe([[0, 0], [0.2, 0], [0.22, 0.02], [0.25, 0.25], [0.27, 0.46], [0.25, 0.46], [0.23, 0.26], [0.19, 0.06], [0, 0.06]], hi ? 64 : 10);
  add({ name: 'cup', geometry: place(cup, [-1.62, 0.41, 0.42], 0), albedo: C('#e4ddcc'), albedo2: C('#e4ddcc'), pattern: 0, uvScale: 1.5, hull: true, isGround: false, particleWeight: 0.8 });

  // apple + stem
  const R = 0.3;
  const apple = lathe(appleProfile(R, hi ? 40 : 8), hi ? 48 : 9);
  add({ name: 'apple', geometry: place(apple, [0.85, 0.015, 0.55], 0.3), albedo: C('#c5302a'), albedo2: C('#d8b84a'), pattern: 2, uvScale: 1.8, hull: true, isGround: false, particleWeight: 1 });
  const stem = new THREE.CylinderGeometry(0.014, 0.02, 0.16, hi ? 8 : 4);
  stem.rotateZ(0.25);
  add({ name: 'apple stem', geometry: place(stem, [0.86, 0.015 + R * 2 * 0.88 - R * 0.2 + 0.07, 0.55]), albedo: C('#5a3a29'), albedo2: C('#5a3a29'), pattern: 0, uvScale: 0.5, hull: true, isGround: false, particleWeight: 0.2 });

  // lemon
  const lemon = new THREE.SphereGeometry(0.21, hi ? 40 : 8, hi ? 28 : 6);
  const lp = lemon.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < lp.count; i++) {
    const x = lp.getX(i) / 0.21;
    const tip = 1 + 0.22 * Math.pow(Math.abs(x), 10);
    lp.setX(i, lp.getX(i) * 1.32 * tip);
  }
  add({ name: 'lemon', geometry: place(lemon, [1.55, 0.2, 1.05], 0.9, [1, 0.92, 0.92]), albedo: C('#f0c331'), albedo2: C('#f0c331'), pattern: 0, uvScale: 1.6, hull: true, isGround: false, particleWeight: 1 });

  // pear + stem
  const pear = lathe(pearProfile(hi ? 40 : 8), hi ? 48 : 9);
  add({ name: 'pear', geometry: place(pear, [0.25, 0, 1.05], 0), albedo: C('#9db948'), albedo2: C('#9db948'), pattern: 0, uvScale: 1.8, hull: true, isGround: false, particleWeight: 1 });
  const pstem = new THREE.CylinderGeometry(0.012, 0.018, 0.14, hi ? 8 : 4);
  pstem.rotateZ(-0.35);
  add({ name: 'pear stem', geometry: place(pstem, [0.23, 0.82, 1.05]), albedo: C('#5a3a29'), albedo2: C('#5a3a29'), pattern: 0, uvScale: 0.5, hull: true, isGround: false, particleWeight: 0.2 });

  return objs;
}

/**
 * Edge list with adjacency for the geometric-line pass:
 * per edge, its endpoints and the two adjacent face normals. Border edges (one face)
 * are flagged.
 */
export function buildEdges(g: THREE.BufferGeometry) {
  const pos = g.attributes.position as THREE.BufferAttribute;
  const { ids, points } = weldIds(g);
  const edges = new Map<string, { a: number; b: number; normals: THREE.Vector3[] }>();
  forEachTriangle(g, (i0, i1, i2) => {
    const va = new THREE.Vector3().fromBufferAttribute(pos, i0);
    const vb = new THREE.Vector3().fromBufferAttribute(pos, i1);
    const vc = new THREE.Vector3().fromBufferAttribute(pos, i2);
    const n = new THREE.Vector3().subVectors(vb, va).cross(new THREE.Vector3().subVectors(vc, va));
    if (n.lengthSq() < 1e-14) return; // degenerate (teapot poles)
    n.normalize();
    const tri = [ids[i0], ids[i1], ids[i2]];
    for (let k = 0; k < 3; k++) {
      const a = tri[k], b = tri[(k + 1) % 3];
      if (a === b) continue;
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      let e = edges.get(key);
      if (!e) { e = { a: Math.min(a, b), b: Math.max(a, b), normals: [] }; edges.set(key, e); }
      e.normals.push(n);
    }
  });
  const list = [...edges.values()];
  const A = new Float32Array(list.length * 3);
  const B = new Float32Array(list.length * 3);
  const N1 = new Float32Array(list.length * 3);
  const N2 = new Float32Array(list.length * 3);
  const info = new Float32Array(list.length * 2);
  list.forEach((e, i) => {
    const pa = points[e.a], pb = points[e.b];
    A.set([pa.x, pa.y, pa.z], i * 3);
    B.set([pb.x, pb.y, pb.z], i * 3);
    const n1 = e.normals[0];
    const border = e.normals.length !== 2;
    const n2 = border ? n1 : e.normals[1];
    N1.set([n1.x, n1.y, n1.z], i * 3);
    N2.set([n2.x, n2.y, n2.z], i * 3);
    info.set([border ? 1 : 0, Math.random()], i * 2);
  });
  return { A, B, N1, N2, info, count: list.length };
}

/** Area-weighted surface samples for the stroke particles and the 2D-pattern anchoring. */
export function sampleSurfaces(objs: SceneObject[], total: number) {
  const tris: { o: SceneObject; a: number; b: number; c: number; area: number }[] = [];
  let sum = 0;
  for (const o of objs) {
    const pos = o.geometry.attributes.position as THREE.BufferAttribute;
    forEachTriangle(o.geometry, (a, b, c) => {
      const va = new THREE.Vector3().fromBufferAttribute(pos, a);
      const vb = new THREE.Vector3().fromBufferAttribute(pos, b);
      const vc = new THREE.Vector3().fromBufferAttribute(pos, c);
      const area = new THREE.Vector3().subVectors(vb, va).cross(new THREE.Vector3().subVectors(vc, va)).length() * 0.5 * o.particleWeight;
      if (area <= 0) return;
      sum += area;
      tris.push({ o, a, b, c, area: sum });
    });
  }
  const P = new Float32Array(total * 3);
  const N = new Float32Array(total * 3);
  const Col = new Float32Array(total * 3);
  const Rnd = new Float32Array(total);
  const isGround = new Uint8Array(total);
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  const na = new THREE.Vector3(), nb = new THREE.Vector3(), nc = new THREE.Vector3();
  for (let i = 0; i < total; i++) {
    const r = Math.random() * sum;
    let lo = 0, hi = tris.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (tris[m].area < r) lo = m + 1; else hi = m; }
    const t = tris[lo];
    const g = t.o.geometry;
    const pos = g.attributes.position as THREE.BufferAttribute;
    const nor = g.attributes.normal as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute | undefined;
    let u = Math.random(), v = Math.random();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const w = 1 - u - v;
    va.fromBufferAttribute(pos, t.a); vb.fromBufferAttribute(pos, t.b); vc.fromBufferAttribute(pos, t.c);
    na.fromBufferAttribute(nor, t.a); nb.fromBufferAttribute(nor, t.b); nc.fromBufferAttribute(nor, t.c);
    const p = va.clone().multiplyScalar(w).addScaledVector(vb, u).addScaledVector(vc, v);
    const n = na.clone().multiplyScalar(w).addScaledVector(nb, u).addScaledVector(nc, v).normalize();
    let col = t.o.albedo;
    if (t.o.pattern === 1 && uv) {
      const tu = uv.getX(t.a) * w + uv.getX(t.b) * u + uv.getX(t.c) * v;
      const tv = uv.getY(t.a) * w + uv.getY(t.b) * u + uv.getY(t.c) * v;
      const f = (x: number) => x - Math.floor(x);
      if (f(tu * 7) > 0.82 || f(tv * 7) > 0.82) col = t.o.albedo2;
    }
    P.set([p.x, p.y, p.z], i * 3);
    N.set([n.x, n.y, n.z], i * 3);
    Col.set([col.r, col.g, col.b], i * 3);
    Rnd[i] = Math.random();
    isGround[i] = t.o.isGround ? 1 : 0;
  }
  return { P, N, Col, Rnd, isGround, count: total };
}
