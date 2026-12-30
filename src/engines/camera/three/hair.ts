// Sculpted hair: thick, tapering locks laid over a smooth cap, as in modelling clay.
import * as THREE from "three";

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
export const SKULL_C = V(0, 3.7, -2.6), SKULL_R = V(10, 10.7, 10.7); // must match scripts/build-person.mjs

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
  /** Cut straight across instead of rounded off. */
  blunt?: boolean;
  /** What the lock wraps around, if not the head. */
  centre?: THREE.Vector3;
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
  add({ path, r, flat = 0.72, taper = 0.6, tone = 1, loose = 0, blunt, centre = SKULL_C }: Lock, along = 16, around = 12) {
    const curve = new THREE.CatmullRomCurve3(path), base = this.pos.length / 3;
    const p = V(0, 0, 0), t = V(0, 0, 0), out = V(0, 0, 0), side = V(0, 0, 0);
    for (let j = 0; j <= along; j++) {
      const k = blunt ? 1 - (1 - j / along) ** 1.25 : j / along; // closer rows where a straight cut turns under
      curve.getPoint(k, p);
      curve.getTangent(k, t);
      // The broad face of the lock looks away from the skull.
      out.copy(p).sub(centre).normalize();
      side.crossVectors(t, out).normalize();
      out.crossVectors(side, t).normalize();
      // Rounded ends, full middle
      const round = Math.sqrt(Math.max(0, 1 - Math.abs(2 * k - 1) ** (blunt ? 60 : 7))), w = r * round * THREE.MathUtils.lerp(1, taper, k);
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

export type HairStyle = "quiff" | "waves" | "curls" | "afro" | "bob" | "combed" | "bun" | "long" | "straight" | "sleek" | "braids" | "ponytail" | "swept" | "cropped";

export function hairLocks(style: HairStyle): THREE.BufferGeometry {
  if (style === "cropped") return new THREE.BufferGeometry(); // only the short growth on the head itself
  const b = new LockBuilder({ quiff: 11, waves: 5, curls: 23, afro: 31, bob: 8, combed: 17, bun: 41, long: 13, straight: 29, sleek: 37, braids: 3, ponytail: 19, swept: 7, cropped: 1 }[style]);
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
      const u = i / 11, az = s * mix(53 + layer * 6, 178, u), ph = i * 0.55 + (s > 0 ? 1 : 0) + layer * 0.5, wave = 0.62 + b.rnd() * 0.1;
      const from = mix(37, 118, u), path = [over(9, from + 4, 0.5), over(9 + s * 17, from + 3, 1.0 + layer * 0.45), over(9 + s * 38, mix(33, 118, u), 1.15 + layer * 0.55)];
      path.push(scalp(az * 0.99, 22, 1.2 + layer * 0.6));
      const hip = scalp(az, 2, 1.2 + layer * 0.65);
      for (let k = 0; k < 8; k++) path.push(V(hip.x * (1.03 + 0.05 * Math.sin((k / 7) * Math.PI) - 0.014 * k) + Math.cos(ph + k * 1.25) * wave * 0.55, hip.y - 0.4 - k * 2.6, hip.z * mix(1, 0.86, k / 7) + Math.sin(ph + k * 1.25) * wave * 0.8));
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
  } else if (style === "long" || style === "straight" || style === "sleek") {
    // Parted on one side; broad smooth panels rise off the parting and fall over the shoulders.
    const long = style === "long", sleek = style === "sleek", part = sleek ? -3 : -13;
    for (const layer of [0, 1]) for (const s of [-1, 1]) for (let i = 0; i < 12; i++) {
      const u = i / 11, front = Math.max(0, 1 - u * 3), tucked = sleek && s > 0, az = s * mix((tucked ? 97 : long ? 57 : 53) + layer * 5, 180, u), from = mix(36, 122, u); // tucked behind one ear
      const reach = s > 0 ? 40 - part : 40 + part, out = 1.1 + layer * 0.45, puff = (tucked ? 0.55 : sleek || s < 0 ? 0.75 : 1.15) * (1 - u * 0.6);
      const path = [over(part, from + 4, 0.4), over(part + s * reach * 0.32, from + 4, out + 0.8 * puff), scalp(az * mix(tucked ? 0.5 : 0.62, 1, u), mix(tucked ? 42 : 37, 48, u), out + puff), scalp(az * mix(tucked ? 0.84 : 0.88, 1, u), mix(tucked ? 25 : 22, 26, u), out + 0.7 * puff)];
      const hip = scalp(az, 2, out + 0.45 * puff), drop = long ? mix(21, 17, u) + b.rnd() * 1.2 - layer * 1.2 : sleek ? 18 : 15.5, n = 7;
      for (let k = 0; k < n; k++) {
        const v = k / (n - 1), bow = Math.sin(v * Math.PI), tip = Math.max(0, v - 0.7) / 0.3;
        const wide = 1 + (long ? 0.05 : 0.02) * bow - (long ? 0.1 : 0.03) * v;
        path.push(V(hip.x * wide + (long ? s * tip * tip * 1.3 * front : 0), hip.y - 0.4 - v * drop, hip.z * mix(1, 0.9, v) + (long ? 2.6 : 0.6) * v * front));
      }
      b.add({ path, r: mix(tucked ? 1.9 : 2.3, 2.75, Math.min(1, u * 3)) + b.rnd() * 0.12, flat: mix(0.42, 0.32, u), taper: long ? mix(0.42, 0.85, Math.min(1, u * 2.5)) : 1, blunt: !long, tone: (layer ? 1 : 0.82) + b.rnd() * 0.05, loose: long ? 1 : 0.6 }, 84, 14);
    }
  } else if (style === "braids") {
    // Drawn back under a cap into two plaits that fall in front of the shoulders.
    for (const s of [-1, 1]) {
      const spine = new THREE.CatmullRomCurve3([V(s * 9.2, -2.6, -4.2), V(s * 10.3, -5.2, -2.6), V(s * 10.7, -9, -0.6), V(s * 10.5, -13, 0.6), V(s * 10.3, -16.5, 1)]);
      for (let i = 0; i < 6; i++) b.add({ path: [scalp(s * (84 + i * 17), 22, 0.35), scalp(s * (92 + i * 14), 2, 0.75), scalp(s * (100 + i * 8), -20, 0.7), spine.getPoint(0.04)], r: 1.45, flat: 0.55, taper: 0.7, tone: 0.92 + b.rnd() * 0.05 }, 22, 12);
      const turns = 3.6;
      for (let k = 0; k < 3; k++) {
        const path: THREE.Vector3[] = [];
        for (let j = 0; j <= 44; j++) {
          const v = j / 44, a = v * turns * Math.PI * 2 + (k * Math.PI * 2) / 3, slim = mix(1, 0.72, v);
          path.push(spine.getPoint(v * 0.86).add(V(Math.sin(a) * 1.12 * slim, 0, Math.sin(2 * a) * 0.58 * slim)));
        }
        b.add({ path, r: 1.14, flat: 0.78, taper: 0.72, tone: 1, loose: 0.7, centre: V(s * 10.4, -8, -30) }, 110, 12);
      }
      // Band and loose end
      const tie = spine.getPoint(0.86), ring: THREE.Vector3[] = [];
      for (let j = 0; j <= 10; j++) { const a = (j / 10) * Math.PI * 2.1; ring.push(tie.clone().add(V(Math.cos(a) * 0.62, 0, Math.sin(a) * 0.62))); }
      b.add({ path: ring, r: 0.4, taper: 1, tone: 0.6, loose: 0.7 }, 24, 10);
      for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2, q = V(Math.cos(a), 0, Math.sin(a)); b.add({ path: [tie.clone().addScaledVector(q, 0.2), tie.clone().addScaledVector(q, 0.85).add(V(0, -1.6, 0)), tie.clone().addScaledVector(q, 0.6).add(V(s * 0.2, -3.3, 0)), tie.clone().addScaledVector(q, 0.12).add(V(s * 0.5, -4.7, 0))], r: 0.85, flat: 0.8, taper: 0.25, loose: 0.9 }, 18, 10); }
    }
  } else if (style === "ponytail") {
    // Swept up off the neck to a high tail, with a parted fringe curving round the temples.
    const knot = over(4, 112, 1.6);
    for (let i = 0; i < 24; i++) {
      const az = mix(-172, 172, i / 23), f = Math.max(0, Math.cos(THREE.MathUtils.degToRad(az)));
      b.add({ path: [scalp(az, mix(-14, 49, f ** 0.7), -0.6), scalp(az * 0.99, mix(14, 56, f), 1.05), scalp(az, mix(44, 70, f), 1.5 + f * 0.8), knot.clone().add(V(Math.sin(az / 57.3) * 0.8, 0, Math.cos(az / 57.3) * 0.8))], r: 1.75, flat: 0.5, taper: 0.55, tone: 0.92 + b.rnd() * 0.06 }, 30, 12);
    }
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
      const q = i / 3, wide = s < 0 ? 1 : 1.04;
      b.add({ path: [over(-4 + s * 1, 46 + q * 15, 1.2), over(-4 + s * 13, 42 + q * 13, 2.6 + q * 0.3), scalp(s * (33 + q * 9) * wide, 31 + q * 8, 2.5), scalp(s * (53 + q * 9) * wide, 16 + q * 5, 2.0), scalp(s * (64 + q * 9), 0, 1.7), scalp(s * (69 + q * 9), -17 + q * 3, 1.3), scalp(s * (70 + q * 9), -30 + q * 6, 1.4)], r: 2.1, flat: 0.45, taper: 0.22, tone: 0.93 + q * 0.08, loose: 0.35 }, 56, 14);
    }
    const ring: THREE.Vector3[] = [], up = knot.clone().sub(SKULL_C).normalize(), x = V(1, 0, 0), y = up.clone().cross(x);
    for (let j = 0; j <= 12; j++) { const a = (j / 12) * Math.PI * 2.1; ring.push(knot.clone().addScaledVector(up, 0.5).addScaledVector(x, Math.cos(a) * 1.5).addScaledVector(y, Math.sin(a) * 1.5)); }
    b.add({ path: ring, r: 0.65, taper: 1, tone: 0.75 }, 32, 10);
    for (let i = 0; i < 13; i++) {
      // The tail arches up, then falls behind one shoulder and flicks out.
      const a = i * 2.4, w = Math.sqrt(i / 13), ox = Math.cos(a) * w, oz = Math.sin(a) * w, at = (px: number, py: number, pz: number, k: number) => V(px + ox * k, py + oz * k * 0.45, pz + oz * k);
      b.add({ path: [knot.clone().add(V(ox * 0.6, 0, oz * 0.6)), at(3.2, 18.2, -8.5, 1.9), at(8.8, 16.4, -10, 2.6), at(12.6, 9.5, -9.6, 3.0), at(13.4, 1, -8.4, 3.2), at(12.6, -7, -7, 2.9), at(12.8, -12.5, -6, 1.9), at(15.6, -16 + b.rnd() * 0.8, -5.2, 0.8)], r: 2.15, flat: 0.72, taper: 0.4, tone: 0.97 + b.rnd() * 0.07, loose: 1 }, 60, 14);
    }
  } else if (style === "swept") {
    // Short back and sides; broad smooth waves combed up off the forehead and back.
    for (let i = 0; i < 10; i++) {
      const side = mix(-48, 42, i / 9), e = Math.abs(side) / 48, tall = 1 - e * e * 0.55;
      b.add({ path: [over(side - 2, 33 + e * 6, 0.1), over(side - 3, 37 + e * 5, 1.9 * tall), over(side + 1, 49, 3.9 * tall), over(side + 9, 70, 3.5 * tall), over(side + 13, 98, 2.2), over(side + 9, 132, 0.8)], r: 2.25, flat: 0.5, taper: 0.7, tone: 0.98 + b.rnd() * 0.03 }, 48, 20);
    }
    for (const s of [-1, 1]) for (let i = 0; i < 6; i++) b.add({ path: [scalp(s * (64 + i * 20), 25, 0.2), scalp(s * (72 + i * 20), 38, 0.9), scalp(s * (86 + i * 17), 58, 1.2)], r: 1.8, flat: 0.45, taper: 0.7, tone: 0.9 }, 20, 12);
  } else if (style === "bun") {
    // Pulled back tight into a knot at the crown, with one strand that got away.
    for (let i = 0; i < 13; i++) {
      const side = mix(-62, 62, i / 12), e = Math.abs(side) / 62;
      b.add({ path: [over(side, 35 + e * 6, 0.1), over(side, 43 + e * 3, 1.0), over(side * 0.82, 66, 1.9), over(side * 0.45, 88, 1.8), over(side * 0.1, 100, 1.3)], r: 1.55, flat: 0.66, taper: 0.6, tone: 0.95 + b.rnd() * 0.06 }, 26, 14);
    }
    for (let i = 0; i < 12; i++) {
      const az = mix(-150, 150, i / 11);
      if (Math.abs(az) < 62) continue;
      b.add({ path: [scalp(az, 24, 0.2), scalp(az, 42, 0.9), scalp(az, 62, 1.2), over(0, 108, 1.2)], r: 1.9, flat: 0.5, taper: 0.5, tone: 0.92 }, 20, 12);
    }
    // The knot: strands wrapped side by side over a ball, with one turn round its foot.
    const knot = over(6, 90, 3.3), up = knot.clone().sub(SKULL_C).normalize().add(V(0.12, 0, -0.1)).normalize(), x = V(1, 0, 0.35).addScaledVector(up, -up.x).normalize(), y = up.clone().cross(x);
    for (let k = 0; k < 5; k++) {
      const w = (k - 2) * 0.88, q = Math.sqrt(2.75 ** 2 - w * w) - 0.75, path: THREE.Vector3[] = [];
      for (let j = 0; j <= 8; j++) { const a = mix(-0.75, Math.PI + 0.75, j / 8); path.push(knot.clone().addScaledVector(x, w * (1 - 0.25 * Math.max(0, -Math.sin(a)))).addScaledVector(y, Math.cos(a) * q).addScaledVector(up, Math.sin(a) * q)); }
      b.add({ path, r: 0.98, flat: 0.85, taper: 1, tone: 0.98 + b.rnd() * 0.05, centre: knot }, 30, 14);
    }
    const ring: THREE.Vector3[] = [];
    for (let j = 0; j <= 14; j++) { const a = (j / 14) * Math.PI * 2.1; ring.push(knot.clone().addScaledVector(x, Math.cos(a) * 1.75).addScaledVector(y, Math.sin(a) * 1.75).addScaledVector(up, -1.75)); }
    b.add({ path: ring, r: 0.75, flat: 0.8, taper: 1, tone: 0.85 }, 40, 12);
    b.add({ path: [over(8, 56, 1.4), over(14, 41, 3.1), over(21, 28, 2.7), over(25, 17, 1.3), over(23, 8, 0.8)], r: 0.95, flat: 0.6, taper: 0.22, tone: 1.05, loose: 0.25 }, 26, 12);
  } else {
    // Combed back from a high forehead, close to the head
    for (let i = 0; i < 15; i++) {
      const side = mix(-66, 66, i / 14), e = Math.abs(side) / 66;
      b.add({ path: [over(side * 0.96, 43 + e * 4, 0.35), over(side, 58, 1.25), over(side * 1.02, 88, 1.35), over(side, 118, 1.2), over(side * 0.92, 150, 0.7)], r: 1.3, flat: 0.62, taper: 0.8, tone: 0.96 + b.rnd() * 0.06 }, 26, 12);
    }
  }
  return b.build();
}
