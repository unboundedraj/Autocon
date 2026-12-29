// Shared tools for sculpting Mystic Cam characters: distance fields, meshing and GLB export.
import { writeFileSync, mkdirSync } from "node:fs";

// ------------------------------------------------------------------ vectors and distance fields
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const mix = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const step = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const bell = (p, c, r) => Math.exp(-(((p[0] - c[0]) / r[0]) ** 2) - ((p[1] - c[1]) / r[1]) ** 2 - ((p[2] - c[2]) / r[2]) ** 2);

export const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
export const smax = (a, b, k) => -smin(-a, -b, k);
export function ellipsoid(p, c, r) {
  const q = sub(p, c), a = [q[0] / r[0], q[1] / r[1], q[2] / r[2]], b = [a[0] / r[0], a[1] / r[1], a[2] / r[2]];
  const k0 = len(a), k1 = len(b);
  return k1 < 1e-9 ? -Math.min(...r) : (k0 * (k0 - 1)) / k1;
}
export function cone(p, a, b, ra, rb, flat = 1) {
  const ab = sub(b, a), t = clamp(dot(sub(p, a), ab) / dot(ab, ab)), c = add(a, ab, t);
  const q = sub(p, c);
  return Math.hypot(q[0], q[1] * flat, q[2]) - mix(ra, rb, t);
}
export const grad = (f, p, e = 0.02) => norm([
  f([p[0] + e, p[1], p[2]]) - f([p[0] - e, p[1], p[2]]),
  f([p[0], p[1] + e, p[2]]) - f([p[0], p[1] - e, p[2]]),
  f([p[0], p[1], p[2] + e]) - f([p[0], p[1], p[2] - e]),
]);

// ------------------------------------------------------------------ surface nets
export function mesh(f, lo, hi, cell) {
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

/** Area-weighted vertex normals. */
export function vertexNormals(verts, tris) {
  const out = verts.map(() => [0, 0, 0]);
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = tris.slice(t, t + 3), u = sub(verts[b], verts[a]), v = sub(verts[c], verts[a]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const i of [a, b, c]) out[i] = add(out[i], n);
  }
  return out.map(norm);
}

/**
 * Writes public/mystic-cam/models/<name>.glb. `attributes` maps names to { rows, size, bytes? };
 * `shapes` maps ARKit names to (point, index) => displacement from the neutral pose.
 */
export function writeGlb(name, neutral, tris, attributes_, shapes) {
  if (neutral.length > 65535) throw new Error("too many vertices");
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
  const attributes = Object.fromEntries(Object.entries(attributes_).map(([k, a]) => [k, a.bytes ? u8(a.rows, a.size) : f32(a.rows, a.size)]));
  const ix = new Uint16Array(tris);
  accessors.push({ bufferView: view(ix, 34963), componentType: 5123, count: ix.length, type: "SCALAR" });
  const indices = accessors.length - 1, names = Object.keys(shapes);
  const targets = names.map((n) => ({ POSITION: sparse(neutral.map((p, i) => shapes[n](p, i))) }));
  const json = {
    asset: { version: "2.0", generator: `mystic-cam build-${name}` }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name }],
    meshes: [{ name, primitives: [{ attributes, indices, targets, material: 0 }], weights: names.map(() => 0), extras: { targetNames: names } }],
    materials: [{ name: "skin", pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.6 } }],
    buffers: [{ byteLength: offset }], bufferViews: views, accessors,
  };
  let js = Buffer.from(JSON.stringify(json));
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 32)]);
  const bin = Buffer.concat(chunks), hd = Buffer.alloc(12), h1 = Buffer.alloc(8), h2 = Buffer.alloc(8);
  hd.write("glTF", 0); hd.writeUInt32LE(2, 4); hd.writeUInt32LE(28 + js.length + bin.length, 8);
  h1.writeUInt32LE(js.length, 0); h1.write("JSON", 4); h2.writeUInt32LE(bin.length, 0); h2.write("BIN\0", 4);
  mkdirSync(new URL("../public/mystic-cam/models/", import.meta.url), { recursive: true });
  writeFileSync(new URL(`../public/mystic-cam/models/${name}.glb`, import.meta.url), Buffer.concat([hd, h1, js, h2, bin]));
  console.log(`${name}.glb: ${((28 + js.length + bin.length) / 1024).toFixed(0)} KB, ${names.length} expressions`);
}
