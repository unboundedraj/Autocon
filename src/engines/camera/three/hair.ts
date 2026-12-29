// Sculpted hair: thick, tapering locks laid over a smooth cap, as in modelling clay.
import * as THREE from "three";

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const SKULL_C = V(0, 3.7, -2.6), SKULL_R = V(10, 10.7, 10.7); // must match scripts/build-person.mjs

/** A point on the scalp: azimuth 0 faces the camera and grows toward +x, elevation 90° is the crown. */
export function scalp(az: number, el: number, lift = 0) {
  const a = THREE.MathUtils.degToRad(az), e = THREE.MathUtils.degToRad(el);
  const d = V(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
  return d.clone().multiply(SKULL_R).add(SKULL_C).addScaledVector(d, lift);
}

/** The same surface measured from the front hairline backwards: `back` 30° is the hairline, 90° the crown. */
export function over(side: number, back: number, lift = 0) {
  const s = THREE.MathUtils.degToRad(side), b = THREE.MathUtils.degToRad(back);
  const d = V(Math.sin(s), Math.cos(s) * Math.sin(b), Math.cos(s) * Math.cos(b));
  return d.clone().multiply(SKULL_R).add(SKULL_C).addScaledVector(d, lift);
}

export type Lock = {
  path: THREE.Vector3[];
  /** Half width, and how flat the lock lies (1 = round). */
  r: number; flat?: number;
  /** Width at the tip relative to the root. */
  taper?: number;
  /** Paint: 1 is the base colour, lower is darker. */
  tone?: number;
  /** How freely the tip swings. */
  loose?: number;
};

export class LockBuilder {
  private pos: number[] = [];
  private uv: number[] = [];
  private tone: number[] = [];
  private sway: number[] = [];
  private index: number[] = [];
  private seed: number;
  constructor(seed: number) { this.seed = seed; }
  /** Repeatable randomness in -1..1. */
  rnd() {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return (this.seed / 4294967296) * 2 - 1;
  }
  add({ path, r, flat = 0.72, taper = 0.6, tone = 1, loose = 0 }: Lock, along = 16, around = 12) {
    const curve = new THREE.CatmullRomCurve3(path), base = this.pos.length / 3;
    const p = V(0, 0, 0), t = V(0, 0, 0), out = V(0, 0, 0), side = V(0, 0, 0);
    for (let j = 0; j <= along; j++) {
      const k = j / along;
      curve.getPoint(k, p);
      curve.getTangent(k, t);
      // The broad face of the lock looks away from the skull.
      out.copy(p).sub(SKULL_C).normalize();
      side.crossVectors(t, out).normalize();
      out.crossVectors(side, t).normalize();
      // Rounded ends, full middle
      const round = Math.sqrt(Math.max(0, 1 - Math.abs(2 * k - 1) ** 7)), w = r * round * THREE.MathUtils.lerp(1, taper, k);
      for (let i = 0; i <= around; i++) {
        const a = (i / around) * Math.PI * 2;
        this.pos.push(...p.clone().addScaledVector(side, Math.cos(a) * w).addScaledVector(out, Math.sin(a) * w * flat).toArray());
        this.uv.push(i / around, k);
        // Darker at the root and along the creases between locks.
        this.tone.push(tone * (0.62 + 0.38 * Math.min(1, k * 2.2)) * (0.66 + 0.34 * Math.max(0, Math.sin(a))));
        this.sway.push(k * k * loose);
        if (j < along && i < around) { const q = base + j * (around + 1) + i, n = q + around + 1; this.index.push(q, n, q + 1, q + 1, n, n + 1); }
      }
    }
    return this;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("_tone", new THREE.Float32BufferAttribute(this.tone, 1));
    g.setAttribute("_sway", new THREE.Float32BufferAttribute(this.sway, 1));
    g.setIndex(this.index);
    g.computeVertexNormals();
    return g;
  }
}

export type HairStyle = "quiff" | "waves" | "curls" | "afro" | "bob" | "combed";

export function hairLocks(style: HairStyle): THREE.BufferGeometry {
  const b = new LockBuilder({ quiff: 11, waves: 5, curls: 23, afro: 31, bob: 8, combed: 17 }[style]);
  const mix = THREE.MathUtils.lerp;
  if (style === "quiff") {
    // Thick locks from the hairline back, each sweeping up and over to one side and lying on the next.
    for (let row = 0; row < 8; row++) for (let i = 0; i < 8; i++) {
      const back = row / 7, side = mix(-50, 46, (i + (row % 2) * 0.5) / 7.5) + b.rnd() * 2, edge = Math.abs(side) / 50;
      const root = over(side, mix(38, 150, back) + edge * 5 * (1 - back), -0.1), up = root.clone().sub(SKULL_C).normalize();
      const rise = mix(4.7, 1.9, back) * (1 - edge * 0.35), reach = mix(5.8, 4.8, back) + b.rnd() * 0.5;
      const go = V(0.80 + b.rnd() * 0.12, 0.05, mix(-0.55, -0.75, back) + b.rnd() * 0.12).normalize();
      b.add({
        path: [root.clone().add(V(-0.3 * (1 - back), -0.75 * (1 - back), 0.2 * (1 - back))), root.clone().addScaledVector(up, rise * 0.55).add(V(-0.2, 0.2, 0.8 * (1 - back))), root.clone().addScaledVector(up, rise).addScaledVector(go, reach * 0.5), root.clone().addScaledVector(up, rise * 0.86).addScaledVector(go, reach).add(V(0, -0.3, 0))],
        r: 1.36 + b.rnd() * 0.13, flat: 0.8, taper: 0.55, tone: 0.95 + b.rnd() * 0.08, loose: 0.12,
      }, 18, 14);
    }
  } else if (style === "waves") {
    // From a side parting, sweeping off the forehead and down past the shoulders.
    for (const layer of [0, 1]) for (const s of [-1, 1]) for (let i = 0; i < 12; i++) {
      const u = i / 11, az = s * mix(46 + layer * 7, 178, u), ph = i * 0.55 + (s > 0 ? 1 : 0) + layer * 0.5, wave = 0.62 + b.rnd() * 0.1;
      const from = mix(37, 118, u), path = [over(9, from + 4, 0.5), over(9 + s * 17, from + 3, 1.0 + layer * 0.45), over(9 + s * 38, mix(33, 118, u), 1.15 + layer * 0.55)];
      path.push(scalp(az * 0.99, 22, 1.2 + layer * 0.6));
      const hip = scalp(az, 2, 1.2 + layer * 0.65);
      for (let k = 0; k < 8; k++) path.push(V(hip.x * (1 - 0.012 * k) + Math.cos(ph + k * 1.25) * wave * 0.55, hip.y - 0.4 - k * 2.6, hip.z * mix(1, 0.86, k / 7) + Math.sin(ph + k * 1.25) * wave * 0.8));
      b.add({ path, r: 2.05 + b.rnd() * 0.15, flat: 0.42, taper: 0.62, tone: (layer ? 1 : 0.84) + b.rnd() * 0.05, loose: 1 }, 40, 12);
    }
  } else if (style === "curls" || style === "afro") {
    const afro = style === "afro", n = afro ? 380 : 190;
    for (let i = 0; i < n; i++) {
      // Even spread over the scalp
      const y = 1 - (i / (n - 1)) * 1.24, th = i * 2.399963, el = THREE.MathUtils.radToDeg(Math.asin(y)), az = ((THREE.MathUtils.radToDeg(th) + 180) % 360) - 180;
      const front = Math.cos(THREE.MathUtils.degToRad(az)), side = Math.abs(Math.sin(THREE.MathUtils.degToRad(az)));
      if (el < (front > 0 ? mix(14, 37, front ** 0.7) : mix(14, -14, 1 - side ** 6))) continue;
      // The rim of an afro rolls in to meet the hairline.
      const low = front > 0 ? mix(14, 37, front ** 0.7) : -14, rim = Math.min(1, (el - low) / 17);
      const c = scalp(az, el, afro ? mix(0.5, 2.75, Math.sqrt(Math.max(0, rim * (2 - rim)))) + b.rnd() * 0.2 : 1.05 + b.rnd() * 0.45);
      const nrm = c.clone().sub(SKULL_C).normalize(), u = V(nrm.z, 0.3, -nrm.x).cross(nrm).normalize(), w = nrm.clone().cross(u);
      const rad = (afro ? 0.72 : 1.12) + b.rnd() * 0.14, spin = b.rnd() > 0 ? 1 : -1, off = b.rnd() * 3.1, path: THREE.Vector3[] = [];
      for (let k = 0; k <= 7; k++) {
        const a = off + spin * (k / 7) * Math.PI * (afro ? 1.8 : 2.2), q = rad * mix(1, 0.35, k / 7);
        path.push(c.clone().addScaledVector(u, Math.cos(a) * q).addScaledVector(w, Math.sin(a) * q).addScaledVector(nrm, mix(-0.8, 0.7, k / 7)));
      }
      b.add({ path, r: (afro ? 0.78 : 0.98) + b.rnd() * 0.07, flat: 0.95, taper: 0.85, tone: 0.97 + b.rnd() * 0.1, loose: 0.08 }, afro ? 11 : 16, afro ? 7 : 9);
    }
  } else if (style === "bob") {
    for (const layer of [0, 1]) for (let i = 0; i < 22; i++) {
      const az = mix(-180, 180, (i + layer * 0.5) / 22), f = Math.abs(az) < 46;
      const top = scalp(az * 0.8, 84, 0.5), path = [top];
      for (const el of f ? [66, 48, 34, 21] : [64, 40, 16, -6]) path.push(scalp(az, el, 0.95 + layer * 0.4 + (f ? 0.35 : 0)));
      if (!f) { const e = path[path.length - 1]; path.push(V(e.x * 1.02, e.y - 3.4, e.z * 1.0), V(e.x * 0.96, e.y - 6.4 + b.rnd() * 0.15, e.z * 0.95)); }
      b.add({ path, r: f ? 1.7 : 1.95, flat: 0.34, taper: f ? 0.92 : 0.8, tone: (layer ? 1 : 0.85) + b.rnd() * 0.04, loose: f ? 0.05 : 0.55 }, 26, 10);
    }
  } else {
    // Combed back from a high forehead, close to the head
    for (let i = 0; i < 15; i++) {
      const side = mix(-66, 66, i / 14), e = Math.abs(side) / 66;
      b.add({ path: [over(side * 0.96, 43 + e * 4, 0.35), over(side, 58, 1.25), over(side * 1.02, 88, 1.35), over(side, 118, 1.2), over(side * 0.92, 150, 0.7)], r: 1.3, flat: 0.62, taper: 0.8, tone: 0.96 + b.rnd() * 0.06 }, 26, 12);
    }
  }
  return b.build();
}
