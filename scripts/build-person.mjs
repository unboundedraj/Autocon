// Sculpts the head shared by Mystic Cam's cartoon people and writes public/mystic-cam/models/person.glb.
//   node scripts/build-person.mjs
//
// Meshed with the mouth open as an ellipse. Every mouth shape is then a new outline for that ellipse:
// the lips follow it exactly and the skin around follows smoothly, corners included.
// Identity shapes (id*) make different people from the same head.
import { add, bell, clamp, cone, ellipsoid, grad, len, mesh, mix, smax, smin, step, sub, vertexNormals, writeGlb } from "./sculpt.mjs";

const EYE = [3.75, 2.45, 6.35], EYE_R = [2.1, 2.05, 1.5]; // inside the eyelids in three/people.ts, so skin and lids meet cleanly
const MY = -5.1, A = 3.0, B = 1.5; // the open mouth while meshing

const ear = (p) => {
  const c = Math.cos(0.42), s = Math.sin(0.42), e = sub(p, [9.75, 0.7, -2.5]), q = [e[0] * c + e[2] * s, e[1] - e[2] * 0.12, -e[0] * s + e[2] * c];
  const lobe = ellipsoid(q, [0, 0, 0], [0.95, 2.75 - 0.12 * q[1], 1.85]);
  return smax(lobe, -ellipsoid(q, [0.95, 0.25, 0.35], [0.75, 1.75, 1.05]), 0.5); // hollowed
};
function solid(p0) {
  // The face narrows evenly from the cheekbones to the chin.
  const p = [Math.abs(p0[0]) / (1 - 0.12 * step(-3, -11, p0[1])), p0[1], p0[2]];
  let d = ellipsoid(p, [0, 3.7, -2.6], [10.0, 10.7, 10.7]);
  d = smin(d, ellipsoid(p, [0, -4.3, 0.9], [8.6, 7.0, 8.0]), 4.4); // jaw
  d = smin(d, ellipsoid(p, [4.0, -3.6, 4.0], [3.9, 3.4, 3.6]), 3.0); // cheeks
  d = smin(d, ellipsoid(p, [0, -8.2, 4.6], [4.0, 2.4, 2.8]), 3.6); // chin
  d = smax(d, (-10.75 - p[1]) * 0.86 + (5.2 - p[2]) * 0.5, 1.5); // the jaw's edge, rising from the chin to the ear
  d = smin(d, cone(p, [0, 2.6, 7.3], [0, -0.7, 8.7], 0.7, 1.05), 1.7); // nose
  d = smin(d, ellipsoid(p, [0, -1.15, 9.2], [1.35, 1.12, 1.35]), 0.7);
  d = smin(d, ellipsoid(p, [1.15, -1.45, 8.5], [0.85, 0.75, 0.95]), 0.6);
  d = smin(d, ear(p), 0.7);
  return smax(d, -ellipsoid(p, EYE, EYE_R), 0.3);
}
const rho = (x, y, a = A, b = B) => Math.hypot(x / a, (y - MY) / b);
/** Signed distance to the mouth's outline, seen from the front. */
const outline = (x, y) => { const k0 = rho(x, y), k1 = Math.hypot(x / A ** 2, (y - MY) / B ** 2); return k1 < 1e-6 ? -B : (k0 * (k0 - 1)) / k1; };
const cavity = (p) => { const e = outline(p[0], p[1]), z = 3.6 - p[2]; return Math.hypot(Math.max(e, 0), Math.max(z, 0)) + Math.min(Math.max(e, z), 0); };
const lips = (p) => { const e = outline(p[0], p[1]); return Math.hypot(e - 0.32, solid(p) * (p[1] > MY ? 1.15 : 1.0)) - (p[1] > MY ? 0.36 : 0.42); };
const head = (p) => {
  let d = solid(p);
  if (p[2] > 2) {
    if (rho(p[0], p[1]) < 2.2) d = smin(d, lips(p), 0.5);
    d = smax(d, -cavity(p), 0.26);
  }
  return d;
};

const { verts: ajar, tris } = mesh(head, [-12.5, -13, -14.5], [12.5, 15.5, 12], 0.36);
console.log(`head: ${ajar.length} vertices, ${tris.length / 3} triangles`);

// ------------------------------------------------------------------ mouth
/** Outline of a mouth: half-width, height above and below its line, corner lift on each side, whole-mouth shift. */
const REST = { a: 2.75, up: 0, down: 0, left: 0.42, right: 0.42, y: 0, out: 0, chin: 0 };
function shape(p, i, o_) {
  const o = { ...REST, ...o_ };
  const front = step(1.5, 4.5, p[2]), r = rho(p[0], p[1]), th = Math.atan2((p[1] - MY) / B, p[0] / A), c = Math.cos(th), s = Math.sin(th);
  const lift = c > 0 ? o.left : o.right;
  // Where this direction's point of the outline goes
  const tx = o.a * c, ty = MY + o.y + (s > 0 ? o.up : o.down) * s + lift * c * c - Math.max(0, lift) * 0.22 * (1 - c * c);
  const dx = tx - A * c, dy = ty - (MY + B * s);
  const f = (r < 1 ? r : Math.exp(-(((r - 1) / 1.15) ** 2))) * front;
  let q = [p[0] + dx * f, p[1] + dy * f, p[2]];
  if (r < 1) q[1] += (1 - r) * front * (o.y + (MY - q[1]) * 0); // the inside follows
  // Slide along the face rather than off it.
  const s0 = solid(p), skin = step(-1.7, -0.7, s0) * (r < 1 ? 0 : 1);
  for (let k = 0; k < 3 && skin > 0; k++) { const g = grad(solid, q), e = (s0 - solid(q)) * skin; q = add(q, g, clamp(e, -0.5, 0.5)); }
  const low = step(MY + 0.2, MY - 3.2, p[1]) * step(-4, 3, p[2]);
  q[1] -= o.chin * low;
  q[2] += o.out * Math.exp(-((Math.max(0, r - 1) / 0.9) ** 2)) * front;
  return q;
}
const neutral = ajar.map((p, i) => shape(p, i, {}));
const to = (o) => (p, i) => sub(shape(ajar[i], i, o), p);
const plus = (f, g) => (p, i) => add(f(p, i), g(p, i));
const cheek = (s) => (p) => { const c = bell(p, [s * 4.9, -1.8, 6.4], [3.1, 2.5, 4.2]); return [s * 0.08 * c, 0.6 * c, 0.42 * c]; };
const brow = (s, x, r, v) => (p) => { const b = bell(p, [s * x, 5.9, 6.6], [r, 1.5, 4]) * step(5.0, 6.2, p[1]); return v.map((n, k) => n * b * (k === 0 ? s : 1)); };

const SHAPES = {
  jawOpen: to({ a: 2.45, up: 0.35, down: 3.1, left: 0.1, right: 0.1, chin: 1.9 }),
  mouthSmileLeft: plus(to({ a: 3.35, left: 1.5, down: 0.12, up: 0.12 }), cheek(1)),
  mouthSmileRight: plus(to({ a: 3.35, right: 1.5, down: 0.12, up: 0.12 }), cheek(-1)),
  mouthFrownLeft: to({ left: -0.85 }),
  mouthFrownRight: to({ right: -0.85 }),
  mouthPucker: to({ a: 1.25, up: 0.16, down: 0.16, left: 0.05, right: 0.05, out: 0.95 }),
  mouthFunnel: to({ a: 1.5, up: 0.85, down: 1.0, left: 0.05, right: 0.05, out: 0.8 }),
  mouthUpperUp: to({ up: 0.95 }),
  mouthLowerDown: to({ down: 0.95 }),
  mouthLeft: to({ a: 2.6, y: 0.05, left: 0.45 }),
  cheekPuff: (p) => { const f = (s) => bell(p, [s * 5.4, -4.2, 5.5], [2.8, 2.7, 4.2]); return [1.5 * (f(1) - f(-1)), 0, 1.3 * (f(1) + f(-1))]; },
  cheekSquintLeft: (p) => [0, 0.55 * bell(p, [4.4, -0.6, 7], [2.5, 1.3, 3]), 0.3 * bell(p, [4.4, -0.6, 7], [2.5, 1.3, 3])],
  cheekSquintRight: (p) => [0, 0.55 * bell(p, [-4.4, -0.6, 7], [2.5, 1.3, 3]), 0.3 * bell(p, [-4.4, -0.6, 7], [2.5, 1.3, 3])],
  browInnerUp: (p) => add(brow(1, 2.2, 2.0, [0, 0.8, 0.15])(p), brow(-1, 2.2, 2.0, [0, 0.8, 0.15])(p)),
  browDownLeft: brow(1, 2.6, 2.4, [-0.4, -0.45, 0.55]),
  browDownRight: brow(-1, 2.6, 2.4, [-0.4, -0.45, 0.55]),
  noseSneerLeft: (p) => [0, 0.45 * bell(p, [1.4, -1.2, 8.8], [1.1, 1.1, 2]), 0],
  noseSneerRight: (p) => [0, 0.45 * bell(p, [-1.4, -1.2, 8.8], [1.1, 1.1, 2]), 0],
  // ---- people
  idJawWide: (p) => { const w = step(1, -6.5, p[1]) * step(-7, -1, p[2]); return [Math.sign(p[0]) * 0.95 * w * step(2.5, 6, Math.abs(p[0])), -0.35 * w * step(-7, -10, p[1]), 0.2 * w]; },
  idJawSlim: (p) => { const w = step(0.5, -7, p[1]); return [-p[0] * 0.06 * w, 0, 0]; },
  idNoseBig: (p) => { const n = bell(p, [0, -1.0, 9.4], [2.4, 1.9, 2.6]); return [p[0] * 0.38 * n, -0.2 * n, 0.75 * n]; },
  idNoseSmall: (p) => { const n = bell(p, [0, -1.0, 9.4], [2.3, 1.9, 2.4]); return [-p[0] * 0.3 * n, 0.22 * n, -0.6 * n]; },
  idNoseWide: (p) => { const n = bell(p, [0, -1.4, 9], [2.6, 1.3, 2.4]); return [p[0] * 0.5 * n, 0, -0.15 * n]; },
  idLipsFull: (p, i) => { const e = outline(ajar[i][0], ajar[i][1]), w = Math.exp(-(((e - 0.3) / 0.4) ** 2)) * step(4, 6, p[2]) * step(-0.5, 0, solid(ajar[i])); return [0, Math.sign(ajar[i][1] - MY) * 0.22 * w, 0.28 * w]; },
  idCheeksFull: (p) => { const f = (s) => bell(p, [s * 6, -4.2, 3.5], [4, 4, 5.5]); return [0.45 * (f(1) - f(-1)), 0, 0.4 * (f(1) + f(-1))]; },
};

const zone = ajar.map((p) => {
  const e = outline(p[0], p[1]), s = solid(p), inside = p[2] > 2 ? step(0.12, -0.12, cavity(p) - 0.12) * step(-0.12, -0.55, s) : 0;
  const n = grad(solid, p);
  let ao = 0, w = 1;
  for (let k = 1; k <= 5; k++) { const h = k * 0.55; ao += w * (h - solid(add(p, n, h))); w *= 0.62; }
  const lip = p[2] > 3 ? step(0.86, 0.6, e) * (1 - inside) : 0;
  return [inside, lip, clamp(1 - ao * 0.3, 0.35, 1), clamp(step(8.7, 9.4, Math.abs(p[0])) * step(4.2, 3.2, Math.abs(p[1] - 0.7)))];
});
writeGlb("person", neutral, tris, {
  POSITION: { rows: neutral, size: 3 }, NORMAL: { rows: vertexNormals(neutral, tris), size: 3 }, _ZONE: { rows: zone, size: 4, bytes: true },
  _MOUTH: { rows: ajar.map((p) => [p[2] > 2 ? outline(p[0], p[1]) : 9, p[1] - MY, 0]), size: 3 }, // distance to the lips' outline
}, SHAPES);
