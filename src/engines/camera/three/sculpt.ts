// Parts shared by sculpted characters (scripts/build-*.mjs): the morphing head, eyelids and springs.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { shapeKey } from "./glb";

type Morph = { name: string; idx: Uint32Array; pos: Float32Array; nor: Float32Array };
export type Sculpt = { index: THREE.BufferAttribute; pos: Float32Array; nor: Float32Array; geometry: THREE.BufferGeometry; morphs: Morph[] };

function areaNormals(p: ArrayLike<number>, ix: ArrayLike<number>, out: Float32Array) {
  out.fill(0);
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [a, b, c]) { out[i] += nx; out[i + 1] += ny; out[i + 2] += nz; }
  }
  for (let i = 0; i < out.length; i += 3) {
    const l = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1;
    out[i] /= l; out[i + 1] /= l; out[i + 2] /= l;
  }
  return out;
}

const loaded = new Map<string, Promise<Sculpt>>();
/** Loaded once and shared; each character moves its own copy of the positions. */
export function loadSculpt(url: string): Promise<Sculpt> {
  let p = loaded.get(url);
  if (!p) {
    p = new GLTFLoader().loadAsync(url).then((g) => {
      let mesh: THREE.Mesh | null = null;
      g.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh; });
      const geo = mesh!.geometry as THREE.BufferGeometry, dict = mesh!.morphTargetDictionary!;
      const pos = geo.getAttribute("position").array as Float32Array, index = geo.getIndex()!;
      const nor = areaNormals(pos, index.array, new Float32Array(pos.length));
      const moved = new Float32Array(pos.length), mn = new Float32Array(pos.length);
      const morphs = Object.entries(dict).map(([name, k]): Morph => {
        const d = geo.morphAttributes.position![k].array;
        for (let i = 0; i < pos.length; i++) moved[i] = pos[i] + d[i];
        areaNormals(moved, index.array, mn);
        const idx: number[] = [];
        for (let i = 0; i < pos.length; i += 3) {
          if (Math.abs(d[i]) + Math.abs(d[i + 1]) + Math.abs(d[i + 2]) > 1e-4 || Math.abs(mn[i] - nor[i]) + Math.abs(mn[i + 1] - nor[i + 1]) + Math.abs(mn[i + 2] - nor[i + 2]) > 0.01) idx.push(i);
        }
        const pick = (f: (i: number) => number) => Float32Array.from(idx.flatMap((i) => [f(i), f(i + 1), f(i + 2)]));
        return { name: shapeKey(name), idx: Uint32Array.from(idx), pos: pick((i) => d[i]), nor: pick((i) => mn[i] - nor[i]) };
      });
      return { index, pos, nor, morphs, geometry: geo };
    }).catch((e) => { loaded.delete(url); throw e; });
    loaded.set(url, p);
  }
  return p;
}

/** One character's moving copy of a sculpt. Morphs run on the CPU, once, however many layers draw the result. */
export class SculptRig {
  readonly position: THREE.BufferAttribute;
  readonly normal: THREE.BufferAttribute;
  private last: number[] = [];
  constructor(readonly model: Sculpt) {
    this.position = new THREE.BufferAttribute(model.pos.slice(), 3).setUsage(THREE.DynamicDrawUsage);
    this.normal = new THREE.BufferAttribute(model.nor.slice(), 3).setUsage(THREE.DynamicDrawUsage);
  }
  /** `after` may move the positions further before they are uploaded. */
  pose(weight: (name: string) => number, after?: (p: Float32Array) => void) {
    const w = this.model.morphs.map((k) => weight(k.name));
    // Nothing to do while the face holds still.
    if (!after && this.last.length && w.every((v, i) => Math.abs(v - this.last[i]) < 0.0015)) return;
    this.last = w;
    const P = this.position.array as Float32Array, N = this.normal.array as Float32Array;
    P.set(this.model.pos);
    N.set(this.model.nor);
    for (const [m, k] of this.model.morphs.entries()) {
      if (w[m] < 0.002) continue;
      for (let i = 0; i < k.idx.length; i++) {
        const v = k.idx[i];
        for (let q = 0; q < 3; q++) { P[v + q] += k.pos[i * 3 + q] * w[m]; N[v + q] += k.nor[i * 3 + q] * w[m]; }
      }
    }
    after?.(P);
    this.position.needsUpdate = this.normal.needsUpdate = true;
  }
}

/** A lid: part of a shell around the eyeball with real thickness and a dark lash edge. Rotates about x. */
export function lidGeometry(upper: boolean, eyeR: number, colour: string, rim: string) {
  const U = 48, r1 = eyeR * 1.10, r0 = eyeR * 1.015, back = 1.95;
  // Profile from the outer back edge, forward to the rim, round it, and under.
  const prof: [number, number, number][] = [];
  for (let k = 0; k <= 12; k++) prof.push([back * (1 - k / 12) + 0.05, r1, 0]);
  for (let k = 1; k <= 5; k++) { const a = (k / 6) * Math.PI; prof.push([0.05 - Math.sin(a) * 0.055, (r1 + r0) / 2 + (Math.cos(a) * (r1 - r0)) / 2, 1]); }
  prof.push([0.06, r0, 1], [0.35, r0, 1]);
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const skin = new THREE.Color(colour), dark = new THREE.Color(rim);
  prof.forEach(([v, r, lash], j) => {
    for (let i = 0; i <= U; i++) {
      const u = (i / U) * Math.PI, a = upper ? v : -v;
      pos.push(Math.cos(u) * r, Math.sin(u) * Math.sin(a) * r, Math.sin(u) * Math.cos(a) * r);
      const c = skin.clone().lerp(dark, Math.max(lash, THREE.MathUtils.smoothstep(0.2 - v, 0, 0.12)));
      col.push(c.r, c.g, c.b);
      if (i < U && j < prof.length - 1) {
        const p = j * (U + 1) + i, q = p + U + 1;
        if (upper) idx.push(p, p + 1, q, p + 1, q + 1, q);
        else idx.push(p, q, p + 1, p + 1, q, q + 1);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Tips (ears, antennas) that trail behind the head and settle: damped springs driven by each tip's acceleration. */
export class TipSprings {
  private last: (THREE.Vector3 | null)[];
  private vel: THREE.Vector3[];
  private x: THREE.Vector3[];
  private dx: THREE.Vector3[];
  private inv = new THREE.Matrix4();
  constructor(private tips: THREE.Vector3[], private stiffness = 260, private damping = 13, private push = 0.55, private reach = 2.6) {
    this.last = tips.map(() => null);
    [this.vel, this.x, this.dx] = [0, 0, 0].map(() => tips.map(() => new THREE.Vector3()));
  }
  step(head: THREE.Matrix4, dt: number): THREE.Vector3[] {
    if (dt <= 0) return this.x;
    this.inv.copy(head).invert();
    this.tips.forEach((at, i) => {
      const tip = at.clone().applyMatrix4(head), old = this.last[i];
      this.last[i] = tip;
      if (!old || old.distanceTo(tip) > 30) { this.vel[i].set(0, 0, 0); this.x[i].set(0, 0, 0); this.dx[i].set(0, 0, 0); return; }
      const v = tip.clone().sub(old).divideScalar(dt);
      const a = v.clone().sub(this.vel[i]).divideScalar(dt).clampLength(0, 1500);
      this.vel[i].copy(v);
      const push = a.applyMatrix3(new THREE.Matrix3().setFromMatrix4(this.inv)).multiplyScalar(-this.push);
      // Small steps keep the spring stable at low frame rates.
      const n = Math.ceil(dt / 0.008), h = dt / n;
      for (let k = 0; k < n; k++) {
        this.dx[i].addScaledVector(push, h).addScaledVector(this.x[i], -this.stiffness * h).multiplyScalar(Math.exp(-this.damping * h));
        this.x[i].addScaledVector(this.dx[i], h);
      }
      this.x[i].clampLength(0, this.reach);
      this.x[i].y = Math.min(0.3, this.x[i].y * 0.4);
    });
    return this.x;
  }
}
