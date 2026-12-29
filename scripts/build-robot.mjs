// Sculpts the Mystic Cam robot and writes public/mystic-cam/models/robot.glb.
//   node scripts/build-robot.mjs
//
// One smooth hard shell with raised mounts for the eyes. Panel lines, rivets, cheek lamps and the
// glass mouth panel are drawn from the resting position in three/robot.ts, where they stay crisp.
import { add, bell, clamp, ellipsoid, grad, len, mesh, smax, smin, step, sub, vertexNormals, writeGlb } from "./sculpt.mjs";

const EYE = [4.6, 3.3, 6.9], SOCKET = 3.12, EYE_TURN = 0.2; // must match three/robot.ts

const roundBox = (p, c, half, r) => {
  const q = [0, 1, 2].map((k) => Math.abs(p[k] - c[k]) - half[k] + r);
  return Math.hypot(Math.max(q[0], 0), Math.max(q[1], 0), Math.max(q[2], 0)) + Math.min(Math.max(...q), 0) - r;
};
function head(p0) {
  const p = [Math.abs(p0[0]), p0[1], p0[2]];
  let d = roundBox(p, [0, 2.5, -2.7], [11.0, 12.7, 11.3], 8.8);
  d = smin(d, ellipsoid(p, [0, -5.2, 0.4], [9.6, 6.6, 9.3]), 4.5); // full lower face, over the wearer's chin
  const e = sub(p, EYE), c = Math.cos(EYE_TURN), s = Math.sin(EYE_TURN), q = [e[0] * c - e[2] * s, e[1], e[0] * s + e[2] * c];
  const rim = Math.hypot(q[0], q[1]) - 3.75, face = Math.abs(q[2] + 1.6) - 3.1;
  d = smin(d, Math.hypot(Math.max(rim, 0), Math.max(face, 0)) + Math.min(Math.max(rim, face), 0) - 0.35, 0.7); // eye mounts
  return smax(d, -(len(q) - SOCKET), 0.25);
}
const { verts, tris } = mesh(head, [-13, -14, -16], [13, 17, 14], 0.56);
console.log(`head: ${verts.length} vertices, ${tris.length / 3} triangles`);

const cheek = (p, s) => { const c = bell(p, [s * 6.6, -2.6, 6], [3.2, 2.6, 5]); return [s * 0.35 * c, 0.9 * c, 0.7 * c]; };
const SHAPES = {
  jawOpen: (p) => { const w = step(-2.5, -8.5, p[1]) * step(-6, 3, p[2]); return [0, -1.7 * w, 0.25 * w]; },
  mouthSmileLeft: (p) => cheek(p, 1),
  mouthSmileRight: (p) => cheek(p, -1),
  mouthPucker: (p) => { const m = bell(p, [0, -5.2, 9], [4.5, 3.0, 4]); return [-p[0] * 0.06 * m, 0, 0.8 * m]; },
  cheekPuff: (p) => { const c = bell(p, [6.8, -3.6, 6], [3, 3, 5]), e = bell(p, [-6.8, -3.6, 6], [3, 3, 5]); return [1.3 * (c - e), 0, 1.2 * (c + e)]; },
};
const zone = verts.map((p) => {
  const n = grad(head, p);
  let ao = 0, w = 1;
  for (let k = 1; k <= 5; k++) { const h = k * 0.55; ao += w * (h - head(add(p, n, h))); w *= 0.62; }
  return [0, 0, clamp(1 - ao * 0.36, 0.3, 1), 1];
});
writeGlb("robot", verts, tris, {
  POSITION: { rows: verts, size: 3 }, NORMAL: { rows: vertexNormals(verts, tris), size: 3 }, _ZONE: { rows: zone, size: 4, bytes: true },
}, SHAPES);
