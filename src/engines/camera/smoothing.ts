// Steady face tracking. MediaPipe only smooths landmarks when it tracks a single face, and we
// track two, so raw points jitter and highlights shimmer. This is a One Euro filter (heavy
// smoothing when still, almost none when moving) with one change: the speed that opens the filter
// is measured on whole regions of the face, where noise averages out. A turning head therefore
// opens it immediately and every point keeps up together.

type P3 = { x: number; y: number; z: number };
export type TrackedFace = { norm: P3[]; /** Column-major. */ matrix: Float32Array | null };
export type SteadyFace = TrackedFace & { /** Stable identity: the same person keeps the same slot. */ slot: number; /** Index in the input list. */ index: number };

const MIN_CUTOFF = 0.7; // Hz, for a motionless head
const BETA = 13; // Hz gained per face-width per second
const REGIONS = [
  [10, 109, 338, 151, 67, 297, 108, 337, 69, 299, 104, 333], // forehead
  [50, 101, 118, 117, 123, 187, 205, 36, 147, 213, 192, 116],
  [280, 330, 347, 346, 352, 411, 425, 266, 376, 433, 416, 345],
  [1, 4, 5, 195, 197, 6, 45, 275, 51, 281, 3, 248], // nose
  [152, 175, 199, 200, 148, 377, 171, 396, 208, 428, 176, 400], // chin
];
const alpha = (cutoff: number, dt: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

type Quat = [number, number, number, number];
function toQuat(m: Float32Array): { q: Quat; s: number } {
  const s = Math.hypot(m[0], m[1], m[2]) || 1;
  const [a, b, c, d, e, f, g, h, i] = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]].map((v) => v / s);
  const w = Math.sqrt(Math.max(0, 1 + a + e + i)) / 2, x = Math.sqrt(Math.max(0, 1 + a - e - i)) / 2;
  const y = Math.sqrt(Math.max(0, 1 - a + e - i)) / 2, z = Math.sqrt(Math.max(0, 1 - a - e + i)) / 2;
  return { q: [Math.sign(h - f || 1) * x, Math.sign(c - g || 1) * y, Math.sign(d - b || 1) * z, w], s };
}
function fromQuat([x, y, z, w]: Quat, s: number, t: number[]): Float32Array {
  return new Float32Array([
    (1 - 2 * (y * y + z * z)) * s, 2 * (x * y + z * w) * s, 2 * (x * z - y * w) * s, 0,
    2 * (x * y - z * w) * s, (1 - 2 * (x * x + z * z)) * s, 2 * (y * z + x * w) * s, 0,
    2 * (x * z + y * w) * s, 2 * (y * z - x * w) * s, (1 - 2 * (x * x + y * y)) * s, 0,
    t[0], t[1], t[2], 1,
  ]);
}
/** Normalised blend toward b along the shorter arc; the steps are small, so this equals a slerp. */
function nlerp(a: Quat, b: Quat, k: number): Quat {
  const sign = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
  const q = a.map((v, i) => v + (b[i] * sign - v) * k);
  const n = Math.hypot(...q);
  return q.map((v) => v / n) as Quat;
}

const center = (n: P3[], aspect: number) => ({ x: (n[234].x + n[454].x) / 2, y: ((n[10].y + n[152].y) / 2) * aspect });
const faceWidth = (n: P3[], aspect: number) => Math.max(1e-4, Math.hypot(n[454].x - n[234].x, (n[454].y - n[234].y) * aspect, n[454].z - n[234].z));

class Track {
  private out: Float64Array;
  private raw: Float64Array;
  private vel: Float64Array;
  private speed = 0;
  private regions: number[][];
  private pos: number[] | null = null;
  private quat: Quat | null = null;
  private scale = 1;
  c: { x: number; y: number };
  w: number;
  constructor(f: TrackedFace, private t: number, private aspect: number) {
    this.out = this.pack(f.norm);
    this.raw = this.out.slice();
    this.vel = new Float64Array(this.out.length);
    this.regions = REGIONS.map((r) => this.mean(this.raw, r));
    this.c = center(f.norm, aspect);
    this.w = faceWidth(f.norm, aspect);
    this.pose(f.matrix, 1);
  }
  private pack(n: P3[]) {
    const a = new Float64Array(n.length * 3);
    n.forEach((p, i) => { a[i * 3] = p.x; a[i * 3 + 1] = p.y * this.aspect; a[i * 3 + 2] = p.z; });
    return a;
  }
  private mean(a: Float64Array, idx: number[]) {
    const s = [0, 0, 0];
    for (const i of idx) for (let k = 0; k < 3; k++) s[k] += a[i * 3 + k] / idx.length;
    return s;
  }
  private pose(m: Float32Array | null, k: number) {
    if (!m) { this.pos = this.quat = null; return; }
    const { q, s } = toQuat(m), p = [m[12], m[13], m[14]];
    if (!this.pos || !this.quat) { this.pos = p; this.quat = q; this.scale = s; return; }
    this.pos = this.pos.map((v, i) => v + (p[i] - v) * k);
    this.quat = nlerp(this.quat, q, k);
    this.scale += (s - this.scale) * k;
  }
  step(f: TrackedFace, t: number) {
    const dt = Math.min(0.2, Math.max(1 / 120, (t - this.t) / 1000));
    this.t = t;
    const now = this.pack(f.norm);
    const w = (this.w = faceWidth(f.norm, this.aspect));
    this.c = center(f.norm, this.aspect);
    // Head speed: the fastest region, lightly smoothed.
    let fastest = 0;
    this.regions = REGIONS.map((r, i) => {
      const m = this.mean(now, r), p = this.regions[i];
      fastest = Math.max(fastest, Math.hypot(m[0] - p[0], m[1] - p[1], (m[2] - p[2]) * 0.5) / dt / w);
      return m;
    });
    // Opens at once, closes gently.
    this.speed += (fastest - this.speed) * (fastest > this.speed ? alpha(12, dt) : alpha(4, dt));
    const head = Math.max(0, this.speed - 0.06); // ignore what noise alone produces
    const ka = alpha(1.5, dt);
    for (let i = 0; i < now.length; i += 3) {
      let own = 0;
      for (let k = 0; k < 3; k++) {
        const j = i + k;
        this.vel[j] += ((now[j] - this.raw[j]) / dt / w - this.vel[j]) * ka;
        own += this.vel[j] * this.vel[j] * (k === 2 ? 0.25 : 1);
      }
      const a = alpha(MIN_CUTOFF + BETA * Math.max(head, Math.sqrt(own) - 0.08), dt);
      for (let k = 0; k < 3; k++) this.out[i + k] += (now[i + k] - this.out[i + k]) * a;
    }
    this.raw = now;
    this.pose(f.matrix, alpha(MIN_CUTOFF + BETA * head, dt));
  }
  read(): TrackedFace {
    const norm: P3[] = [];
    for (let i = 0; i < this.out.length; i += 3) norm.push({ x: this.out[i], y: this.out[i + 1] / this.aspect, z: this.out[i + 2] });
    return { norm, matrix: this.pos && this.quat ? fromQuat(this.quat, this.scale, this.pos) : null };
  }
}

/** Follows up to two faces, keeping each in its own slot and steadying it. */
export class FaceSteadier {
  private tracks: (Track | null)[] = [null, null];

  /** `aspect` is frame height / width. */
  update(faces: TrackedFace[], tMs: number, aspect: number): SteadyFace[] {
    const list = faces.slice(0, 2);
    // Distance from a known face, in face widths. Far away means it's someone else (or a jump cut).
    const cost = (slot: number, i: number) => {
      const tr = this.tracks[slot];
      if (!tr) return 1;
      const c = center(list[i].norm, aspect);
      return Math.hypot(c.x - tr.c.x, c.y - tr.c.y) / tr.w;
    };
    const straight = list.reduce((a, _, i) => a + Math.min(2, cost(i, i)), 0);
    const crossed = list.reduce((a, _, i) => a + Math.min(2, cost(1 - i, i)), 0);
    const flip = crossed < straight;
    const next: (Track | null)[] = [null, null];
    const out = list.map((f, index) => {
      const slot = flip ? 1 - index : index;
      const old = this.tracks[slot];
      const tr = old && cost(slot, index) < 0.8 ? old : new Track(f, tMs, aspect);
      if (tr === old) tr.step(f, tMs);
      next[slot] = tr;
      return { ...tr.read(), slot, index };
    });
    this.tracks = next; // anyone not seen this frame is forgotten, so they restart fresh
    return out;
  }
}
