// Sculpts the Mystic Cam fox and writes public/mystic-cam/models/fox.glb.
//   node scripts/build-fox.mjs
//
// The head is one signed distance field with smooth unions, meshed once with the mouth ajar. The same
// vertices are then moved to a closed-mouth neutral and to each expression, stored as morph targets
// under ARKit names. Units are centimetres in MediaPipe's canonical face space (+x = the wearer's
// left, +y up, +z toward the camera); the real head fits inside.
import { writeFileSync, mkdirSync } from "node:fs";

const CELL = 0.5;
const EYE = [4.25, 2.7, 5.35]; // must match three/fox.ts
const HINGE = [0, -2.2, 0], AJAR = 0.3; // radians

// ------------------------------------------------------------------ vectors and distance fields
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const step = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const bell = (p, c, r) => Math.exp(-(((p[0] - c[0]) / r[0]) ** 2) - ((p[1] - c[1]) / r[1]) ** 2 - ((p[2] - c[2]) / r[2]) ** 2);

const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const smax = (a, b, k) => -smin(-a, -b, k);
function ellipsoid(p, c, r) {
  const q = sub(p, c), a = [q[0] / r[0], q[1] / r[1], q[2] / r[2]], b = [a[0] / r[0], a[1] / r[1], a[2] / r[2]];
  const k0 = len(a), k1 = len(b);
  return k1 < 1e-9 ? -Math.min(...r) : (k0 * (k0 - 1)) / k1;
}
function cone(p, a, b, ra, rb, flat = 1) {
  const ab = sub(b, a), t = clamp(dot(sub(p, a), ab) / dot(ab, ab)), c = add(a, ab, t);
  const q = sub(p, c);
  return Math.hypot(q[0], q[1] * flat, q[2]) - mix(ra, rb, t);
}
const swing = (p, a) => {
  const y = p[1] - HINGE[1], z = p[2] - HINGE[2], c = Math.cos(a), s = Math.sin(a);
  return [p[0], HINGE[1] + y * c - z * s, HINGE[2] + y * s + z * c]; // a > 0 drops the jaw
};

// ------------------------------------------------------------------ the fox
const upperMuzzle = (p) => {
  let d = cone(p, [0, -0.7, 4.6], [0, -2.1, 11.2], 4.2, 1.8, 1.0);
  d = smin(d, ellipsoid(p, [1.15, -3.0, 11.0], [1.55, 1.25, 1.8]), 1.2); // whisker pads
  return d;
};
/** In the closed pose. */
const lowerJaw = (p) => smax(cone(p, [0, -5.0, 3.5], [0, -4.75, 10.9], 3.3, 1.5), -(upperMuzzle(p) - 0.03), 0.35);

/** Ear-local coordinates: v runs base (0) to tip (1), u across, w front to back. */
const EAR_A = [6.2, 10.7, -2.6], EAR_B = [10.7, 22.9, -2.2];
const earAxis = norm(sub(EAR_B, EAR_A)), earFront = norm([0.34, -0.1, 1]);
const earW = norm(add(earFront, earAxis, -dot(earFront, earAxis)));
const earU = [earAxis[1] * earW[2] - earAxis[2] * earW[1], earAxis[2] * earW[0] - earAxis[0] * earW[2], earAxis[0] * earW[1] - earAxis[1] * earW[0]];
const EAR_L = len(sub(EAR_B, EAR_A));
const earLocal = (p) => { const q = sub(p, EAR_A); return [dot(q, earU), dot(q, earAxis), dot(q, earW)]; };
function ear(p) {
  const [u, v, w] = earLocal(p), t = clamp(v / EAR_L);
  const half = 4.7 * Math.pow(1 - t, 0.78) * (0.86 + 0.14 * step(0, 0.35, t)) + 0.35;
  // A leaf that curls forward at the sides, hollowed at the front.
  const curl = w - 0.09 * u * u * (1 - t * 0.5);
  const cap = Math.max(v - EAR_L, -2 - v, 0);
  const body = Math.hypot(Math.max(Math.abs(u) - half + 0.7, 0), curl * 0.95, cap) - 0.8 * (1 - t * 0.45);
  const hollow = Math.hypot(Math.max(Math.abs(u) - half + 2.1, 0), (curl - 1.15) * 1.0, Math.max(v - EAR_L * 0.8, 1.6 - v, 0)) - 1.05;
  return smax(body, -hollow, 0.7) * 0.8;
}

function head(p0, ajar = AJAR) {
  const p = [Math.abs(p0[0]), p0[1], p0[2]];
  let d = ellipsoid(p, [0, 3.9, -2.9], [11.2, 11.6, 10.9]);
  d = smin(d, ellipsoid(p, [0, -5.2, 0.4], [6.9, 6.3, 6.6]), 3.4); // over the wearer's chin
  d = smin(d, ellipsoid(p, [6.4, -1.5, 0.6], [5.3, 4.3, 5.4]), 3.2); // cheeks
  d = smin(d, ellipsoid(p, [3.9, 6.5, 5.1], [3.1, 1.5, 2.3]), 1.9); // brow
  d = smin(d, ear(p), 1.7);
  d = smin(d, upperMuzzle(p), 2.3);
  // Eye sockets
  const e = sub(p, EYE), a = 0.2, q = [e[0] * Math.cos(a) + e[1] * Math.sin(a), -e[0] * Math.sin(a) + e[1] * Math.cos(a), e[2]];
  d = smax(d, -ellipsoid(q, [0.32, 0, 0.55], [2.95, 2.75, 3.3]), 0.7);
  return smin(d, lowerJaw(swing(p, -ajar)), 0.55);
}
const grad = (f, p, e = 0.02) => norm([
  f([p[0] + e, p[1], p[2]]) - f([p[0] - e, p[1], p[2]]),
  f([p[0], p[1] + e, p[2]]) - f([p[0], p[1] - e, p[2]]),
  f([p[0], p[1], p[2] + e]) - f([p[0], p[1], p[2] - e]),
]);

// ------------------------------------------------------------------ surface nets
function mesh(f, lo, hi, cell) {
  const n = [0, 1, 2].map((k) => Math.ceil((hi[k] - lo[k]) / cell) + 1);
  const at = (i, j, k) => (k * n[1] + j) * n[0] + i;
  const val = new Float32Array(n[0] * n[1] * n[2]);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) val[at(i, j, k)] = f([lo[0] + i * cell, lo[1] + j * cell, lo[2] + k * cell]);
  const id = new Int32Array(val.length).fill(-1), verts = [], quads = [];
  for (let k = 0; k < n[2] - 1; k++) for (let j = 0; j < n[1] - 1; j++) for (let i = 0; i < n[0] - 1; i++) {
    const c = [0, 0, 0];
    let m = 0;
    const edge = (a, b) => {
      const va = val[at(i + a[0], j + a[1], k + a[2])], vb = val[at(i + b[0], j + b[1], k + b[2])];
      if (va < 0 === vb < 0) return;
      const t = va / (va - vb);
      for (let q = 0; q < 3; q++) c[q] += mix(a[q], b[q], t);
      m++;
    };
    for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { edge([0, x, y], [1, x, y]); edge([x, 0, y], [x, 1, y]); edge([x, y, 0], [x, y, 1]); }
    if (m) { id[at(i, j, k)] = verts.length; verts.push([lo[0] + (i + c[0] / m) * cell, lo[1] + (j + c[1] / m) * cell, lo[2] + (k + c[2] / m) * cell]); }
  }
  for (let k = 1; k < n[2] - 1; k++) for (let j = 1; j < n[1] - 1; j++) for (let i = 1; i < n[0] - 1; i++) {
    const a = val[at(i, j, k)] < 0;
    const face = (b, q) => { if (a !== b) quads.push(a ? q : [q[3], q[2], q[1], q[0]]); };
    face(val[at(i + 1, j, k)] < 0, [id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)]]);
    face(val[at(i, j + 1, k)] < 0, [id[at(i - 1, j, k - 1)], id[at(i - 1, j, k)], id[at(i, j, k)], id[at(i, j, k - 1)]]);
    face(val[at(i, j, k + 1)] < 0, [id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)]]);
  }
  const tris = quads.flatMap(([a, b, c, d]) => len(sub(verts[a], verts[c])) < len(sub(verts[b], verts[d])) ? [a, b, c, a, c, d] : [a, b, d, b, c, d]);
  // Even out the vertices, then pull them back onto the exact surface.
  const ring = verts.map(() => new Set());
  for (const [a, b, c, d] of quads) { ring[a].add(b).add(d); ring[b].add(a).add(c); ring[c].add(b).add(d); ring[d].add(a).add(c); }
  for (let pass = 0; pass < 6; pass++) {
    const old = verts.map((v) => v.slice());
    verts.forEach((v, i) => {
      const c = [0, 0, 0];
      for (const j of ring[i]) for (let q = 0; q < 3; q++) c[q] += old[j][q] / ring[i].size;
      const g = grad(f, v), d = sub(c, v), t = add(d, g, -dot(d, g));
      const p = add(v, t, 0.5);
      for (let q = 0; q < 3; q++) v[q] = p[q];
      for (let s = 0; s < 2; s++) { const h = clamp(f(v), -0.3, 0.3), n2 = grad(f, v); for (let q = 0; q < 3; q++) v[q] -= n2[q] * h * 0.8; }
    });
  }
  return { verts, tris, ring };
}

const t0 = Date.now();
const { verts: ajar, tris, ring } = mesh(head, [-17, -13.5, -15.5], [17, 25.5, 15.5], CELL);
console.log(`head: ${ajar.length} vertices, ${tris.length / 3} triangles, ${Date.now() - t0} ms`);

// ------------------------------------------------------------------ rig weights
/** How much a point belongs to the lower jaw (1) rather than the muzzle and head (0). */
let jawW = ajar.map((p) => {
  const q = [Math.abs(p[0]), p[1], p[2]];
  const lower = lowerJaw(swing(q, -AJAR)), upper = Math.min(upperMuzzle(q), ellipsoid(q, [0, -5.3, 0.4], [7.6, 6.3, 6.7]));
  return step(-0.5, 0.5, upper - lower) * step(3.5, 7.5, p[2]);
});
for (let k = 0; k < 3; k++) jawW = jawW.map((w, i) => mix(w, [...ring[i]].reduce((a, j) => a + jawW[j], 0) / ring[i].size, 0.5));
const jaw = (p, i, a) => { const s = swing(p, a); return add(p, sub(s, p), jawW[i]); };
const neutral = ajar.map((p, i) => jaw(p, i, -AJAR * 0.97));

const side = (p, s) => step(-0.8, 0.8, p[0] * s);
const both = (f) => (p, i) => add(f(p, 1, i), f(p, -1, i));
const CORNER = (s) => [s * 3.0, -3.4, 7.6];
/** Displacements from the neutral pose. ARKit "Left" is the wearer's left: +x. */
const smile = (p, s, i) => {
  const c = bell(p, CORNER(s), [2.2, 1.9, 3.4]), ch = bell(p, [s * 7.2, -1.2, 5], [3.4, 2.8, 5]);
  return [s * (1.6 * c + 0.5 * ch), 2.2 * c + 1.25 * ch + jawW[i] * 0.15, -1.0 * c + 0.7 * ch];
};
const SHAPES = {
  jawOpen: (p, i) => sub(jaw(p, i, 0.5), p),
  mouthSmileLeft: (p, i) => smile(p, 1, i),
  mouthSmileRight: (p, i) => smile(p, -1, i),
  mouthFrownLeft: (p) => { const c = bell(p, CORNER(1), [2, 1.7, 3]); return [0.2 * c, -1.6 * c, -0.1 * c]; },
  mouthFrownRight: (p) => { const c = bell(p, CORNER(-1), [2, 1.7, 3]); return [-0.2 * c, -1.6 * c, -0.1 * c]; },
  mouthPucker: (p) => { const m = bell(p, [0, -3.9, 11], [3.6, 2.1, 4.2]); return [-p[0] * 0.42 * m, 0, 1.6 * m]; },
  browInnerUp: both((p, s) => { const b = bell(p, [s * 3.0, 6.3, 7.4], [2.5, 1.9, 3.5]); return [0, 2.0 * b, 0.4 * b].map((v) => v * step(-0.2, 1.7, eyeDist(p))); }),
  browOuterUpLeft: (p) => { const b = bell(p, [5.9, 6.3, 6.2], [2.4, 1.8, 3.5]); return [0, 1.7 * b, 0.3 * b].map((v) => v * step(-0.2, 1.7, eyeDist(p))); },
  browOuterUpRight: (p) => { const b = bell(p, [-5.9, 6.3, 6.2], [2.4, 1.8, 3.5]); return [0, 1.7 * b, 0.3 * b].map((v) => v * step(-0.2, 1.7, eyeDist(p))); },
  browDownLeft: (p) => { const b = bell(p, [3.5, 6.0, 7.2], [2.9, 1.7, 3.5]); return [-0.7 * b, -1.6 * b, 0.9 * b]; },
  browDownRight: (p) => { const b = bell(p, [-3.5, 6.0, 7.2], [2.9, 1.7, 3.5]); return [0.7 * b, -1.6 * b, 0.9 * b]; },
  cheekPuff: both((p, s) => { const c = bell(p, [s * 6.4, -3.4, 5.6], [3.4, 3.0, 5]) * side(p, s); return [s * 2.3 * c, 0, 1.7 * c]; }),
  cheekSquintLeft: (p) => { const c = bell(p, [5.0, -0.6, 7.5], [2.6, 1.5, 3.5]); return [0, 0.6 * c, 0.3 * c]; },
  cheekSquintRight: (p) => { const c = bell(p, [-5.0, -0.6, 7.5], [2.6, 1.5, 3.5]); return [0, 0.6 * c, 0.3 * c]; },
  noseSneerLeft: (p) => { const c = bell(p, [1.8, 0.2, 9], [1.6, 1.6, 2.6]); return [0, 0.5 * c, 0.1 * c]; },
  noseSneerRight: (p) => { const c = bell(p, [-1.8, 0.2, 9], [1.6, 1.6, 2.6]); return [0, 0.5 * c, 0.1 * c]; },
};

// ------------------------------------------------------------------ colour, fur and occlusion
const NOSE = [0, -1.1, 13];
const neutralN = neutral.map(() => [0, 0, 0]);
for (let t = 0; t < tris.length; t += 3) {
  const [a, b, c] = tris.slice(t, t + 3), u = sub(neutral[b], neutral[a]), v = sub(neutral[c], neutral[a]);
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  for (const i of [a, b, c]) neutralN[i] = add(neutralN[i], n);
}
neutralN.forEach((n, i) => (neutralN[i] = norm(n)));
const zone = [], comb = [], skin = [], furl = [];
/** Distance beyond the eyelids, which reach about 3.35 cm from the eye's centre. */
const eyeDist = (p) => len(sub([Math.abs(p[0]), p[1], p[2]], EYE)) - 3.35;
ajar.forEach((p, i) => {
  const x = Math.abs(p[0]), q = neutral[i], n = grad(head, p);
  const [eu, ev, ew] = earLocal([x, p[1], p[2]]), et = ev / EAR_L;
  const onEar = step(1.5, 3.2, ev) * step(6.4, 5.2, Math.abs(eu)) * step(3.4, 2.2, Math.abs(ew));
  const earN = dot([n[0] * Math.sign(p[0] || 1), n[1], n[2]], earW);
  const inner = onEar * step(0.05, 0.5, earN) * step(0.98, 0.72, et) * step(4.2 * Math.pow(1 - clamp(et), 0.78), 2.6 * Math.pow(1 - clamp(et), 0.78), Math.abs(eu));
  // Cream mask: chin, muzzle sides and cheeks sweeping up and out.
  const line = x < 3 ? mix(-2.15, -1.7, x / 3) : -1.7 + (x - 3) * 0.42 - Math.max(0, x - 8.2) * 1.4;
  let cream = clamp(0.5 + (line - q[1]) / 1.5) * step(-6, -2.5, p[2]);
  cream = Math.max(cream, step(-6.2, -7.6, q[1]) * step(-9, -4, p[2]));
  cream *= 1 - onEar;
  cream = Math.max(cream, inner * 0.9);
  const ed = eyeDist(p), front = step(1, 4, p[2]);
  let dark = step(0.45, 0.05, ed) * front; // eyeliner
  dark = Math.max(dark, bell([x, q[1], 0], [2.35, 0.2, 0], [0.75, 1.9, 9]) * front * 0.42 * step(12, 9, p[2])); // tear line
  dark = Math.max(dark, onEar * (1 - inner) * step(0.52, 0.8, et));
  // Inside of the mouth: surfaces that face each other across the opening.
  // Closed, these surfaces press against something: a small step outward lands inside the head.
  const near = step(4.2, 3.4, x) * step(4, 5.5, p[2]) * step(-1.6, -2.4, q[1]) * step(-7.6, -6.4, q[1]);
  const shut = near && head(add(q, neutralN[i], 0.55), 0), mouth = near * step(0.2, -0.12, shut);
  const lip = near * step(0.4, 0.15, shut) * step(2.7, 1.9, x) * (1 - mouth);
  
  const nose = step(1.9, 1.2, Math.hypot(p[0] / 1.15, (q[1] - NOSE[1]) * 1.25, q[2] - NOSE[2]));

  // Fur length (cm)
  let l = 0.75;
  l = mix(l, 1.75, step(5.5, 9.5, x) * step(3.5, -1.5, q[1]) * step(8, 4, p[2])); // cheek ruff
  l = mix(l, 1.5, step(-7, -10, q[1]));
  l = mix(l, 0.95, step(-2, -7, p[2]));
  l = mix(l, 0.26, step(6.2, 9, p[2]) * step(5, 3, x)); // muzzle
  l = mix(l, 0.42, bell(q, [0, 3.5, 8], [2.6, 3.5, 5])); // bridge
  l = mix(l, 0.4, onEar);
  l = mix(l, 1.15, inner * step(0.62, 0.3, et));
  l *= step(-0.1, 0.85, ed) * front + (1 - front); // clear of the eyes
  l *= (1 - mouth) * (1 - nose) * (1 - lip);
  furl.push(l);

  // Combing: back from the nose, out over the cheeks, up the ears, with a little gravity.
  let c = norm(sub(q, [0, -1.2, 12]));
  c = add(c, [Math.sign(p[0]) * 0.55 * step(3, 8, x), -0.75 * step(3, 9, x) * step(4, -2, q[1]) - 0.25 * step(0, -6, q[1]) + 0.35 * step(3, 8, q[1]), -0.3]);
  // Around the eyes it parts, sweeping away from them.
  const away = norm(sub(p, [Math.sign(p[0] || 1) * EYE[0], EYE[1], EYE[2]]));
  c = add(norm(c), away, 1.6 * step(1.8, 0.2, ed) * front);
  const up = [earAxis[0] * Math.sign(p[0] || 1), earAxis[1], earAxis[2]];
  c = add([c[0] * (1 - onEar), c[1] * (1 - onEar), c[2] * (1 - onEar)], up, onEar);
  comb.push(norm(add(c, n, -dot(c, n))));

  // Occlusion: how closed-in the surface is, sampled along the normal.
  let ao = 0, w = 1;
  for (let k = 1; k <= 5; k++) { const h = k * 0.55; ao += w * (h - head(add(p, n, h))); w *= 0.62; }
  zone.push([cream, dark, clamp(1 - ao * 0.42, 0.25, 1), mouth]);
  const col = [0.5, 0.17, 0.05];
  const paint = (k, to) => { for (let j = 0; j < 3; j++) col[j] = mix(col[j], to[j], k); };
  paint(cream, [0.72, 0.56, 0.42]); paint(inner * 0.8, [0.62, 0.3, 0.24]); paint(dark, [0.028, 0.014, 0.011]); paint(lip, [0.05, 0.022, 0.02]); paint(mouth, [0.16, 0.018, 0.022]); paint(nose, [0.02, 0.014, 0.014]);
  skin.push(col);
});

// ------------------------------------------------------------------ GLB
const chunks = [], views = [], accessors = [];
let offset = 0;
function view(arr, target) {
  const buf = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength), pad = (4 - (buf.length % 4)) % 4;
  views.push({ buffer: 0, byteOffset: offset, byteLength: buf.length, ...(target ? { target } : {}) });
  chunks.push(buf, Buffer.alloc(pad));
  offset += buf.length + pad;
  return views.length - 1;
}
const TYPES = { 1: "SCALAR", 3: "VEC3", 4: "VEC4" };
const bounds = (a, n) => { const min = Array(n).fill(Infinity), max = Array(n).fill(-Infinity); a.forEach((v, i) => { min[i % n] = Math.min(min[i % n], v); max[i % n] = Math.max(max[i % n], v); }); return { min, max }; };
const f32 = (rows, n) => { const a = new Float32Array(rows.flat()); accessors.push({ bufferView: view(a, 34962), componentType: 5126, count: a.length / n, type: TYPES[n], ...bounds(a, n) }); return accessors.length - 1; };
const u8 = (rows, n) => { const a = new Uint8Array(rows.flat().map((v) => Math.round(clamp(v) * 255))); accessors.push({ bufferView: view(a, 34962), componentType: 5121, normalized: true, count: a.length / n, type: TYPES[n] }); return accessors.length - 1; };
/** Morph targets only list the vertices they move. */
const sparse = (d) => {
  const idx = [], val = [];
  d.forEach((v, i) => { if (len(v) > 0.004) { idx.push(i); val.push(...v); } });
  const iv = view(new Uint16Array(idx)), vv = view(new Float32Array(val));
  accessors.push({ componentType: 5126, count: d.length, type: "VEC3", ...bounds([...val, 0, 0, 0], 3), sparse: { count: idx.length, indices: { bufferView: iv, componentType: 5123 }, values: { bufferView: vv } } });
  return accessors.length - 1;
};
if (ajar.length > 65535) throw new Error("too many vertices");
const attributes = {
  POSITION: f32(neutral, 3), NORMAL: f32(neutralN, 3), COLOR_0: u8(skin.map((c) => [...c, 1]), 4),
  _ZONE: u8(zone, 4), _COMB: f32(comb.map((c, i) => c.map((v) => v * furl[i])), 3), // direction × length
};
const ix = new Uint16Array(tris);
accessors.push({ bufferView: view(ix, 34963), componentType: 5123, count: ix.length, type: "SCALAR" });
const indices = accessors.length - 1, names = Object.keys(SHAPES);
const targets = names.map((n) => ({ POSITION: sparse(neutral.map((p, i) => SHAPES[n](p, i))) }));
const json = {
  asset: { version: "2.0", generator: "mystic-cam build-fox" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: "fox" }],
  meshes: [{ name: "fox", primitives: [{ attributes, indices, targets, material: 0 }], weights: names.map(() => 0), extras: { targetNames: names } }],
  materials: [{ name: "skin", pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.6 } }],
  buffers: [{ byteLength: offset }], bufferViews: views, accessors,
};
let js = Buffer.from(JSON.stringify(json));
js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 32)]);
const bin = Buffer.concat(chunks), hd = Buffer.alloc(12), h1 = Buffer.alloc(8), h2 = Buffer.alloc(8);
hd.write("glTF", 0); hd.writeUInt32LE(2, 4); hd.writeUInt32LE(28 + js.length + bin.length, 8);
h1.writeUInt32LE(js.length, 0); h1.write("JSON", 4); h2.writeUInt32LE(bin.length, 0); h2.write("BIN\0", 4);
mkdirSync(new URL("../public/mystic-cam/models/", import.meta.url), { recursive: true });
writeFileSync(new URL("../public/mystic-cam/models/fox.glb", import.meta.url), Buffer.concat([hd, h1, js, h2, bin]));
console.log(`fox.glb: ${((28 + js.length + bin.length) / 1024).toFixed(0)} KB, ${names.length} expressions, ${Date.now() - t0} ms`);
