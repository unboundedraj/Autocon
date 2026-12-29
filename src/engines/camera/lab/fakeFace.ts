// Synthetic face tracking for the lab: the canonical face, posed and given an expression,
// projected into a camera frame exactly as MediaPipe would report it.
import { CANON_POSITIONS } from "../three/canonicalFace";
import { EYE_A, EYE_B, LIPS_INNER } from "../three/masks";
import { toFace, type Face, type Viewport } from "../vision";

const RAD = Math.PI / 180;
export const LAB_FOV = 63;

/** Degrees and cm. yaw > 0 turns toward the right of the picture, pitch > 0 looks up. */
export type Pose = { yaw: number; pitch: number; roll: number; x: number; y: number; z: number };
export type Mood = { smile: number; jaw: number; blink: number; /** Further blendshapes, by ARKit name. */ extra?: Record<string, number> };
export const REST: Pose = { yaw: 0, pitch: 0, roll: 0, x: 0, y: 0, z: -48 };
export const CALM: Mood = { smile: 0, jaw: 0, blink: 0 };

/** Column-major head matrix (rotation then translation). */
export function poseMatrix(p: Pose): Float32Array {
  const cy = Math.cos(p.yaw * RAD), sy = Math.sin(p.yaw * RAD);
  const cx = Math.cos(-p.pitch * RAD), sx = Math.sin(-p.pitch * RAD);
  const cz = Math.cos(p.roll * RAD), sz = Math.sin(p.roll * RAD);
  // R = Rz · Ry · Rx
  return new Float32Array([
    cz * cy, sz * cy, -sy, 0,
    cz * sy * sx - sz * cx, sz * sy * sx + cz * cx, cy * sx, 0,
    cz * sy * cx + sz * sx, sz * sy * cx - cz * sx, cy * cx, 0,
    p.x, p.y, p.z, 1,
  ]);
}

const P = (i: number, a: number) => CANON_POSITIONS[i * 3 + a];
const UPPER_LIP = new Set(LIPS_INNER.slice(LIPS_INNER.length / 2));
const LIP_Y = (P(13, 1) + P(14, 1)) / 2;
const step = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Canonical vertices (cm) with a simple jaw, smile and blink. */
export function moodPositions(m: Mood): Float32Array {
  const out = CANON_POSITIONS.slice();
  const corner = Math.abs(P(61, 0));
  for (let i = 0; i < 468; i++) {
    let [x, y, z] = [P(i, 0), P(i, 1), P(i, 2)];
    if (m.jaw && !UPPER_LIP.has(i) && y < LIP_Y + 0.02) {
      // Swing the lower face around a hinge near the ears; lip corners only follow halfway.
      const nearMouth = Math.abs(y - LIP_Y) < 1.2 ? 1 - step(corner * 0.45, corner * 1.15, Math.abs(x)) * 0.7 : 1;
      const w = Math.max(step(0, 0.35, LIP_Y - y), LIPS_INNER.includes(i) ? 1 : 0) * nearMouth;
      const a = m.jaw * 0.32 * w, hy = 0, hz = -3;
      const dy = y - hy, dz = z - hz;
      y = hy + dy * Math.cos(a) - dz * Math.sin(a);
      z = hz + dy * Math.sin(a) + dz * Math.cos(a);
    }
    if (m.smile) {
      const s = Math.sign(x);
      const w = Math.exp(-(((Math.abs(x) - corner) / 1.5) ** 2) - ((P(i, 1) - LIP_Y) / 1.5) ** 2) * m.smile;
      const c = Math.exp(-(((Math.abs(x) - 4.2) / 1.8) ** 2) - ((P(i, 1) + 0.8) / 1.6) ** 2) * m.smile;
      x += s * 0.75 * w;
      y += 0.65 * w + 0.35 * c;
      z += -0.35 * w + 0.3 * c;
    }
    out.set([x, y, z], i * 3);
  }
  if (m.blink) {
    for (const loop of [EYE_A, EYE_B]) {
      // Contour order: outer corner, lower lid, inner corner, upper lid (mirrored index = same x).
      for (let k = 9; k < 16; k++) {
        const up = loop[k], low = loop[16 - k];
        for (const a of [1, 2]) out[up * 3 + a] += (out[low * 3 + a] - out[up * 3 + a]) * 0.95 * m.blink;
      }
    }
  }
  return out;
}

/** A reproducible random stream, so runs can be compared. */
export function randoms(seed = 1) {
  let s = seed;
  const next = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  return { next, normal: () => Math.sqrt(-2 * Math.log(next() + 1e-9)) * Math.cos(2 * Math.PI * next()) };
}

export type RawFace = { norm: { x: number; y: number; z: number }[]; matrix: number[]; blend: Map<string, number> };

/** Landmarks, head matrix and blendshapes for one frame. `noise` jitters landmarks (px) and pose (cm / degrees). */
export function rawFace(pose: Pose, mood: Mood, vw: number, vh: number, noise?: { px: number; cm: number; deg: number; rnd: ReturnType<typeof randoms> }): RawFace {
  const n = noise;
  const p = n ? {
    yaw: pose.yaw + n.rnd.normal() * n.deg, pitch: pose.pitch + n.rnd.normal() * n.deg, roll: pose.roll + n.rnd.normal() * n.deg,
    x: pose.x + n.rnd.normal() * n.cm, y: pose.y + n.rnd.normal() * n.cm, z: pose.z + n.rnd.normal() * n.cm * 3,
  } : pose;
  const pts = moodPositions(mood);
  const m = poseMatrix(pose);
  const f = vh / 2 / Math.tan((LAB_FOV / 2) * RAD);
  const pxPerCm = f / -pose.z;
  const norm = [];
  for (let i = 0; i < 468; i++) {
    const [x, y, z] = [pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]];
    const X = m[0] * x + m[4] * y + m[8] * z + m[12];
    const Y = m[1] * x + m[5] * y + m[9] * z + m[13];
    const Z = m[2] * x + m[6] * y + m[10] * z + m[14];
    const j = () => (n ? n.rnd.normal() * n.px : 0);
    norm.push({
      x: (vw / 2 + (X / -Z) * f + j()) / vw,
      y: (vh / 2 - (Y / -Z) * f + j()) / vh,
      z: (-(Z - pose.z) * pxPerCm + j() * 1.5) / vw,
    });
  }
  const blend = new Map<string, number>([
    ["eyeBlinkLeft", mood.blink], ["eyeBlinkRight", mood.blink], ["jawOpen", mood.jaw * 0.75],
    ["mouthSmileLeft", mood.smile], ["mouthSmileRight", mood.smile], ["cheekSquintLeft", mood.smile * 0.6], ["cheekSquintRight", mood.smile * 0.6],
    ...Object.entries(mood.extra ?? {}),
  ]);
  return { norm, matrix: Array.from(poseMatrix(p)), blend };
}

export const labFace = (r: RawFace, vp: Viewport): Face => toFace(r.norm, r.blend, vp, r.matrix);
