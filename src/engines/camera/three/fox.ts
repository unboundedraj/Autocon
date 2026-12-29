// The fox: a continuous sculpted head (scripts/build-fox.mjs) wearing real shell fur, with
// refracting eyes, thick eyelids and springy ears.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Avatar } from "./avatars";
import { ShapeSmoother, shapeKey } from "./glb";

const MODEL = "/mystic-cam/models/fox.glb";
const EYE = new THREE.Vector3(4.25, 2.7, 5.35), EYE_R = 3.05, EYE_TILT = 0.2; // must match the build script
const HINGE = new THREE.Vector3(0, -2.2, 0), JAW = 0.5;
const SHELLS = [8, 14, 20]; // by quality level
const EAR_TIP = new THREE.Vector3(10.7, 22.9, -2.2), EAR_BASE = new THREE.Vector3(6.2, 10.7, -2.6);

// ------------------------------------------------------------------ model

type Morph = { name: string; idx: Uint32Array; pos: Float32Array; nor: Float32Array };
type Model = {
  index: THREE.BufferAttribute; pos: Float32Array; nor: Float32Array;
  color: THREE.BufferAttribute; zone: THREE.BufferAttribute; comb: THREE.BufferAttribute;
  morphs: Morph[];
  /** Vertices that sway with each ear, and how much. */
  ears: { idx: number[]; w: number[] }[];
};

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

let model: Promise<Model> | null = null;
/** Loaded once and shared; each fox gets its own moving copy of the positions. */
function loadModel(): Promise<Model> {
  model ??= new GLTFLoader().loadAsync(MODEL).then((g) => {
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
    const ears = [1, -1].map((s) => {
      const idx: number[] = [], w: number[] = [];
      for (let i = 0; i < pos.length; i += 3) {
        const v = (pos[i + 1] - EAR_BASE.y - 1.5) / (EAR_TIP.y - EAR_BASE.y - 1.5);
        if (v > 0 && pos[i] * s > 3.5) { idx.push(i); w.push(v * v); }
      }
      return { idx, w };
    });
    return { index, pos, nor, morphs, ears, color: geo.getAttribute("color") as THREE.BufferAttribute, zone: geo.getAttribute("_zone") as THREE.BufferAttribute, comb: geo.getAttribute("_comb") as THREE.BufferAttribute };
  }).catch((e) => { model = null; throw e; });
  return model;
}

/** Triangles that grow fur; layers skip the eye sockets, nose and mouth. */
function furred(m: Model) {
  const ix = m.index.array, c = m.comb.array, out: number[] = [];
  const has = (i: number) => Math.hypot(c[i * 3], c[i * 3 + 1], c[i * 3 + 2]) > 0.05;
  for (let t = 0; t < ix.length; t += 3) if (has(ix[t]) || has(ix[t + 1]) || has(ix[t + 2])) out.push(ix[t], ix[t + 1], ix[t + 2]);
  return out;
}

// ------------------------------------------------------------------ fur

let strands: THREE.Data3DTexture | null = null;
/**
 * A tiling 3D cell pattern: distance to the nearest hair root (r) and that hair's random number (g).
 * Sampling it with the resting position gives evenly spaced hairs on any shape, with no UVs.
 */
function strandTexture() {
  if (strands) return strands;
  const N = 64, CELLS = 16, S = N / CELLS;
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const root = Array.from({ length: CELLS ** 3 }, () => [0.2 + rnd() * 0.6, 0.2 + rnd() * 0.6, 0.2 + rnd() * 0.6, rnd()]);
  const data = new Uint8Array(N * N * N * 2);
  const m = (v: number) => (v + CELLS) % CELLS;
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const px = (x + 0.5) / S, py = (y + 0.5) / S, pz = (z + 0.5) / S;
    let best = 9, id = 0;
    for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const cx = Math.floor(px) + i, cy = Math.floor(py) + j, cz = Math.floor(pz) + k;
      const r = root[(m(cz) * CELLS + m(cy)) * CELLS + m(cx)];
      const d = Math.hypot(cx + r[0] - px, cy + r[1] - py, cz + r[2] - pz);
      if (d < best) { best = d; id = r[3]; }
    }
    data.set([Math.min(255, best * 255), id * 255], ((z * N + y) * N + x) * 2);
  }
  strands = new THREE.Data3DTexture(data, N, N, N);
  strands.format = THREE.RGFormat;
  strands.minFilter = strands.magFilter = THREE.LinearFilter;
  strands.wrapS = strands.wrapT = strands.wrapR = THREE.RepeatWrapping;
  strands.unpackAlignment = 1;
  strands.needsUpdate = true;
  return strands;
}

const FUR_VARYINGS = /* glsl */ `
varying vec3 vRest;
varying float vShell;
varying vec4 vZone;
varying float vFur;
`;

/** Opaque hide under the fur; also the nose pad, eyelid skin and mouth. This is what hides the face. */
function hideMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec4 _zone;\nvarying vec4 vZone;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvZone = _zone;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec4 vZone;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= vZone.z * mix(1.0, vZone.z, 0.6);")
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.3, vZone.w);");
  };
  return m;
}

function furMaterial(uniforms: Record<string, THREE.IUniform>) {
  const m = new THREE.MeshBasicMaterial();
  m.userData.lit = true;
  // Hairs are cut out with multisample coverage, so they need no sorting. The hide underneath has
  // already made the picture opaque; adding alpha instead of replacing it keeps it that way.
  m.alphaToCoverage = true;
  m.blending = THREE.CustomBlending;
  m.blendSrc = THREE.OneFactor;
  m.blendDst = THREE.ZeroFactor;
  m.blendSrcAlpha = THREE.OneFactor;
  m.blendDstAlpha = THREE.OneFactor;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>
attribute vec4 _zone;
attribute vec3 _comb; // combing direction, as long as the fur
attribute vec3 rest;
uniform float uShells, uAmbient, uKeyPower;
uniform vec3 uKey, uTint;
varying vec3 vLit;
${FUR_VARYINGS}
// The studio's softboxes (see studio.ts) as broad lights. Fur is soft enough to light per vertex,
// which leaves each hair layer with almost nothing to compute per pixel.
float wrap(vec3 n, vec3 l, float w) { return max(0.0, (dot(n, l) + w) / (1.0 + w)); }
vec3 studio(vec3 n) {
  float c = uKey.x, s = uKey.z; // the studio turns with the key light
  vec3 side = normalize(vec3(s, 0.25, -c * 0.6 + 0.35));
  vec3 e = vec3(0.37 + 0.20 * n.y);
  e += vec3(1.0, 0.93, 0.84) * 0.66 * wrap(n, uKey, 0.22);
  e += vec3(0.88, 0.94, 1.0) * 0.24 * wrap(n, side, 0.3);
  e += vec3(0.20) * wrap(n, vec3(0.0, 1.0, 0.0), 0.2) + vec3(0.92, 0.95, 1.0) * 0.35 * wrap(n, normalize(vec3(0.3, 0.5, -0.9)), 0.0);
  return e * uAmbient + uTint * (0.35 * uKeyPower * wrap(n, uKey, 0.15) + 0.05);
}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
vShell = (float(gl_InstanceID) + 1.0) / uShells;
vRest = rest;
vZone = _zone;
vFur = length(_comb);
// Tufts: neighbouring hairs share a slight change of length and direction.
vec3 tuft = sin(rest * 1.9 + sin(rest.yzx * 1.3) * 1.7);
float furLen = vFur * (1.0 + 0.22 * tuft.x * tuft.y);
vec3 up = normalize(normal);
vec3 lean = _comb * mix(2.3, 1.15, smoothstep(0.2, 0.9, vFur)) // short coats lie flat
  + cross(up, _comb) * 0.35 * tuft.z;
transformed += up * furLen * vShell * (1.0 - 0.38 * vShell) + lean * vShell * vShell * 0.62;
vec3 bent = normalize(normalMatrix * (up + lean / max(vFur, 0.05) * vShell * 0.35));
vec3 toEye = normalize(-(modelViewMatrix * vec4(transformed, 1.0)).xyz);
// Light passing through the tips where the coat turns away from us.
float edge = pow(1.0 - clamp(dot(bent, toEye), 0.0, 1.0), 2.5) * vShell;
// A soft sheen across the lie of the hairs.
vec3 strand = normalize(normalMatrix * (lean + up * 0.4));
float sheen = pow(max(0.0, 1.0 - pow(dot(strand, normalize(uKey + toEye)), 2.0)), 14.0) * wrap(bent, uKey, 0.1) * vShell;
vLit = studio(bent) * (1.0 + edge * 0.45) + uTint * sheen * 0.16 * uKeyPower;`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
precision highp sampler3D;
uniform sampler3D uStrands;
uniform float uDensity;
uniform vec3 uBack, uCream, uDark, uDeep;
varying vec3 vLit;
${FUR_VARYINGS}`)
      .replace("#include <color_fragment>", `
if (vFur < 0.05) discard; // bare skin
// Sampled off-axis, or the cells would line up in rows on flat areas such as the brow.
vec2 hair = texture(uStrands, mat3(0.36, 0.48, -0.8, -0.8, 0.6, 0.0, 0.48, 0.64, 0.6) * vRest * uDensity).rg;
float reach = vShell / (0.5 + 0.5 * hair.g);        // hairs end at different heights
float width = 0.62 * sqrt(max(0.0, 1.0 - reach));   // and taper to a point
diffuseColor.a = clamp((width - hair.r) / max(fwidth(hair.r), 0.02) + 0.5, 0.0, 1.0);
// The line running down from the nose to the lips.
float seam = smoothstep(0.17, 0.05, abs(vRest.x)) * smoothstep(9.0, 11.0, vRest.z) * smoothstep(-1.3, -2.0, vRest.y) * smoothstep(-4.6, -4.2, vRest.y);
if (diffuseColor.a < 0.12 || (seam > 0.5 && vShell > 0.45)) discard;
// Each hair picks a side at colour borders, so markings blend like fur, not paint.
float pick = (hair.g - 0.5) * 0.55;
vec3 fur = mix(uBack, uDeep, smoothstep(0.35, 1.0, hair.g) * 0.55);
fur = mix(fur, uCream, smoothstep(0.35, 0.65, vZone.x + pick));
fur = mix(fur, uDark, smoothstep(0.35, 0.65, vZone.y + pick));
float root = smoothstep(0.0, 0.85, vShell / min(1.0, 0.4 + vFur));
vec3 depths = mix(vec3(0.40, 0.33, 0.28), vec3(0.68, 0.56, 0.46), max(smoothstep(0.9, 0.25, vFur), smoothstep(0.4, 0.7, vZone.x)));
diffuseColor.rgb = fur * mix(depths, vec3(1.0), root) * mix(vZone.z, 1.0, 0.35 * vShell) * (1.0 - 0.8 * seam) * (0.88 + 0.24 * hair.g) * vLit;`);
  };
  return m;
}

// ------------------------------------------------------------------ eyes

function eyeMaterial(u: Record<string, THREE.IUniform>) {
  const m = new THREE.MeshPhysicalMaterial({ roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.02 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vEye;\nvarying vec3 vToCam;\nvarying vec3 vHead;\nuniform mat3 uGaze;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
vEye = position;
vToCam = (inverse(modelViewMatrix) * vec4(0.0, 0.0, 0.0, 1.0)).xyz - position;
vHead = uGaze * position;`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
varying vec3 vEye; varying vec3 vToCam; varying vec3 vHead;
uniform vec3 uLight; uniform float uLid; uniform vec3 uGlint; uniform float uPupil;
float h1(float n) { return fract(sin(n * 91.345) * 47453.5453); }
float fibres(float a, float n) { float x = a * n, i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h1(mod(i, n * 6.2832)), h1(mod(i + 1.0, n * 6.2832)), f); }
const float IRIS = 0.84;`)
      .replace("#include <map_fragment>", `
vec3 p = normalize(vEye), eyeV = normalize(vToCam);
vec3 white = vec3(0.86, 0.80, 0.72) * (1.0 - 0.45 * smoothstep(0.55, 1.0, length(p.xy)));
// Look through the cornea at an iris lying behind it.
vec3 r = refract(-eyeV, p, 0.76);
vec2 q = p.xy + r.xy * ((0.42 - p.z) / min(r.z, -0.15));
float d = length(q) / IRIS, a = atan(q.y, q.x);
float f1 = fibres(a + 3.1416, 26.0), f2 = fibres(a + 3.1416, 61.0);
vec3 amber = mix(vec3(0.85, 0.36, 0.035), vec3(0.26, 0.07, 0.01), smoothstep(0.35, 1.0, d + (f1 - 0.5) * 0.28));
amber *= 0.62 + 0.75 * mix(f1, f2, 0.55);
amber = mix(amber, vec3(0.95, 0.56, 0.12), 0.45 * smoothstep(0.17, 0.0, abs(d - 0.52 - f1 * 0.10)));   // collarette
amber *= 1.0 + 1.35 * max(0.0, dot(q / IRIS, -uLight.xy)) * smoothstep(1.0, 0.45, d);                  // light pooling opposite the key
float pup = length(q / vec2(0.92, 1.0)) / IRIS;
vec3 iris = mix(vec3(0.006, 0.004, 0.004), amber, smoothstep(uPupil, uPupil + 0.05, pup));
iris *= mix(1.0, 0.10, smoothstep(0.80, 0.98, d));                                                      // dark ring
float inIris = smoothstep(IRIS + 0.015, IRIS - 0.02, length(p.xy)) * step(0.0, p.z);
diffuseColor.rgb = mix(white, iris, inIris);
// Soft shadow of the upper lid.
vec3 hp = normalize(vHead);
float lidAt = atan(hp.y, max(hp.z, 0.02));
diffuseColor.rgb *= mix(0.22, 1.0, smoothstep(0.02, 0.50, uLid - lidAt));`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * inIris * 0.12;
float spot = smoothstep(0.978, 0.984, dot(hp, uGlint)) * smoothstep(0.0, 0.08, uLid - lidAt);
totalEmissiveRadiance += vec3(1.0, 0.98, 0.95) * spot;`);
  };
  return m;
}

/** A lid: part of a shell around the eyeball with real thickness and a dark lash edge. Rotates about x. */
function lidGeometry(upper: boolean) {
  const U = 48, r1 = EYE_R * 1.10, r0 = EYE_R * 1.015, back = 1.95;
  // Profile from the outer back edge, forward to the rim, round it, and under.
  const prof: [number, number, number][] = [];
  for (let k = 0; k <= 12; k++) prof.push([back * (1 - k / 12) + 0.05, r1, 0]);
  for (let k = 1; k <= 5; k++) { const a = (k / 6) * Math.PI; prof.push([0.05 - Math.sin(a) * 0.055, (r1 + r0) / 2 + (Math.cos(a) * (r1 - r0)) / 2, 1]); }
  prof.push([0.06, r0, 1], [0.35, r0, 1]);
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const skin = new THREE.Color("#c2540f"), dark = new THREE.Color("#1a0d0a");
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

/** Short fur for a lid, in the same coat as the head. */
function lidFur(lid: THREE.BufferGeometry, side: number, shells: number) {
  const p = lid.getAttribute("position"), n = p.count, U = 49;
  const zone = new Float32Array(n * 4), comb = new Float32Array(n * 3), rest = new Float32Array(n * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const ring = Math.floor(i / U);
    a.fromBufferAttribute(p, i);
    // Combed from the edge toward the back of the lid; the rim itself is bare.
    b.fromBufferAttribute(p, Math.max(0, i - U)).sub(a).normalize();
    const len = ring < 11 ? 0.34 : ring === 11 ? 0.2 : 0;
    b.multiplyScalar(ring > 0 ? len : 0).toArray(comb, i * 3);
    if (ring === 0) b.fromBufferAttribute(p, i).sub(a.fromBufferAttribute(p, i + U)).normalize().multiplyScalar(len).toArray(comb, i * 3);
    rest.set([p.getX(i) + side * 7, p.getY(i) + 30, p.getZ(i)], i * 3);
    zone.set([0, ring >= 11 ? 0.8 : 0, 1, 0], i * 4);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(lid.getIndex()!.clone());
  g.setAttribute("position", p.clone());
  g.setAttribute("normal", lid.getAttribute("normal").clone());
  g.setAttribute("_zone", new THREE.BufferAttribute(zone, 4));
  g.setAttribute("_comb", new THREE.BufferAttribute(comb, 3));
  g.setAttribute("rest", new THREE.BufferAttribute(rest, 3));
  g.instanceCount = shells;
  return g;
}

// ------------------------------------------------------------------ nose, tongue, teeth

function noseMesh() {
  const g = new THREE.SphereGeometry(1, 64, 48), p = g.getAttribute("position");
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const x = Math.abs(v.x);
    // Broad on top, tapering below, with a centre groove and two nostrils curling outward.
    v.x *= 1 - 0.34 * THREE.MathUtils.smoothstep(-v.y, -0.1, 1);
    const hole = Math.exp(-(((x - 0.44) / 0.17) ** 2) - ((v.y + 0.12 - (x - 0.44) * 0.5) / 0.2) ** 2);
    const groove = Math.exp(-((x / 0.055) ** 2)) * THREE.MathUtils.smoothstep(-v.y, -0.25, 0.35);
    if (v.z > 0) v.z -= hole * 0.42 + groove * 0.13;
    p.setXYZ(i, v.x * 1.6, v.y * 1.12, v.z * 1.0);
  }
  g.computeVertexNormals();
  const n = new THREE.Mesh(g, new THREE.MeshPhysicalMaterial({ color: "#17100f", roughness: 0.42, clearcoat: 0.55, clearcoatRoughness: 0.28 }));
  n.position.set(0, -1.15, 12.75);
  n.rotation.x = -0.12;
  return n;
}

export function fox(): Avatar {
  const root = new THREE.Group();
  const smooth = new ShapeSmoother();
  const furU = {
    uShells: { value: SHELLS[2] }, uStrands: { value: strandTexture() }, uDensity: { value: 1 / 2.5 },
    uBack: { value: new THREE.Color("#ee7420") }, uDeep: { value: new THREE.Color("#b8450c") },
    uKey: { value: new THREE.Vector3(-0.4, 0.6, 0.7) }, uTint: { value: new THREE.Color(1, 1, 1) }, uAmbient: { value: 0.9 }, uKeyPower: { value: 1.1 },
    uCream: { value: new THREE.Color("#fff3e2") }, uDark: { value: new THREE.Color("#2a1611") },
  };
  const light = new THREE.Vector3(-0.4, 0.6, 0.7);
  let detail = 2;
  let rig: ((s: ReadonlyMap<string, number>, sway: THREE.Vector3[]) => void) | null = null;
  const coats: THREE.InstancedBufferGeometry[] = [];
  const furMat = furMaterial(furU);

  // ---- eyes
  const eyes = [1, -1].map((side) => {
    const g = new THREE.Group();
    g.position.set(EYE.x * side, EYE.y, EYE.z);
    g.rotation.z = EYE_TILT * side;
    const u = { uLight: { value: new THREE.Vector3() }, uLid: { value: 0.7 }, uGlint: { value: new THREE.Vector3(0, 0, 1) }, uPupil: { value: 0.5 }, uGaze: { value: new THREE.Matrix3() } };
    const ball = new THREE.Mesh(new THREE.SphereGeometry(EYE_R, 64, 48), eyeMaterial(u));
    const lidMat = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide });
    const up = new THREE.Mesh(lidGeometry(true), lidMat()), low = new THREE.Mesh(lidGeometry(false), lidMat());
    g.add(ball, up, low);
    for (const lid of [up, low]) {
      const coat = lidFur(lid.geometry, side, SHELLS[2]);
      coats.push(coat);
      const m = new THREE.Mesh(coat, furMat);
      m.renderOrder = 1;
      m.frustumCulled = false;
      lid.add(m);
    }
    root.add(g);
    return { side, g, u, ball, up, low };
  });
  const nose = noseMesh();
  root.add(nose);
  const mouth = new THREE.Group();
  mouth.position.copy(HINGE);
  const tongue = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), new THREE.MeshPhysicalMaterial({ color: "#d9566a", roughness: 0.45, clearcoat: 0.5, clearcoatRoughness: 0.3 }));
  tongue.scale.set(1.6, 0.4, 3.2);
  tongue.rotation.x = 0.06;
  tongue.position.set(0, -4.45, 7.6).sub(HINGE);
  mouth.add(tongue);
  root.add(mouth);
  for (const s of [1, -1]) {
    const t = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.95, 16), new THREE.MeshPhysicalMaterial({ color: "#fff8ea", roughness: 0.3, clearcoat: 0.6 }));
    t.position.set(s * 1.45, -4.15, 10.4);
    t.rotation.x = Math.PI;
    root.add(t);
  }

  // Whiskers, fine and slightly drooping
  const hair = new THREE.MeshStandardMaterial({ color: "#2b1d17", roughness: 0.5 });
  for (const s of [1, -1]) for (let k = 0; k < 4; k++) {
    const from = new THREE.Vector3(s * (1.95 + (k % 2) * 0.25), -2.55 - k * 0.32, 11.3 - (k % 2) * 0.6);
    const curve = new THREE.QuadraticBezierCurve3(from, from.clone().add(new THREE.Vector3(s * 3.4, 0.75 - k * 0.42, -0.6)), from.clone().add(new THREE.Vector3(s * (6.6 - k * 0.35), 0.55 - k * 0.95, -2.6)));
    const g = new THREE.TubeGeometry(curve, 20, 0.045, 5), p = g.getAttribute("position"), at = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) { // taper to a point
      const t = Math.floor(i / 6) / 20;
      curve.getPoint(t, c);
      at.fromBufferAttribute(p, i).sub(c).multiplyScalar(1 - t * 0.85).add(c);
      p.setXYZ(i, at.x, at.y, at.z);
    }
    root.add(new THREE.Mesh(g, hair));
  }

  const avatar: Avatar = {
    root,
    ready: false,
    setDetail: (level) => {
      detail = level;
      furU.uShells.value = SHELLS[level];
      for (const c of coats) c.instanceCount = SHELLS[level];
    },
    update: (_e, t, ctx) => {
      const s = smooth.next(ctx.shapes, t);
      const g = (k: string) => s.get(k) ?? 0;
      rig?.(s, sway.step(ctx.head, smooth.dt));
      mouth.rotation.x = Math.min(1, g("jawOpen") * 1.3) * JAW * 0.92;
      light.copy(ctx.light);
      furU.uKey.value.copy(light);
      furU.uTint.value.copy(ctx.lightColor);
      furU.uKeyPower.value = ctx.keyPower;
      furU.uAmbient.value = ctx.ambient;
      const lookX = (g("eyeLookOutLeft") + g("eyeLookInRight") - g("eyeLookInLeft") - g("eyeLookOutRight")) / 2;
      const lookY = (g("eyeLookUpLeft") + g("eyeLookUpRight") - g("eyeLookDownLeft") - g("eyeLookDownRight")) / 2;
      for (const e of eyes) {
        const n = e.side > 0 ? "Left" : "Right";
        const blink = THREE.MathUtils.smoothstep(g(`eyeBlink${n}`), 0.28, 0.66);
        // A smile squints and lowers the brows a little by itself; that should look merry, not sly.
        const smile = g(`mouthSmile${n}`), frown = Math.max(0, g(`browDown${n}`) - smile * 0.7);
        const squint = Math.min(1, g(`eyeSquint${n}`) * (0.8 - smile * 0.45) + smile * 0.45), wide = g(`eyeWide${n}`);
        const top = THREE.MathUtils.lerp(0.70 + wide * 0.22 + lookY * 0.12 - frown * 0.24 - squint * (0.1 - smile * 0.08), -0.24, blink);
        const bottom = THREE.MathUtils.lerp(0.70 - squint * 0.42, 0.30, blink);
        e.up.rotation.x = -top;
        e.low.rotation.x = bottom;
        // Brows pull the upper lid: angry lids slope in, worried ones slope out.
        e.up.rotation.z = e.side * (frown * 0.32 - g("browInnerUp") * 0.16) * (1 - blink);
        e.ball.rotation.set(-lookY * 0.42, lookX * 0.5, 0);
        e.ball.updateMatrix();
        e.u.uGaze.value.setFromMatrix4(e.ball.matrix);
        e.u.uLid.value = top;
        e.u.uPupil.value = 0.5 + 0.05 * wide;
        // Everything the eye shader compares with is in its own space; the head's turn is taken out.
        tmp.copy(light).transformDirection(inv.copy(ctx.head).invert()).applyAxisAngle(Zaxis, -EYE_TILT * e.side);
        e.u.uLight.value.copy(tmp);
        view.set(0, 0, 1).transformDirection(inv).applyAxisAngle(Zaxis, -EYE_TILT * e.side);
        e.u.uGlint.value.copy(tmp).add(view).normalize();
      }
    },
  };
  const tmp = new THREE.Vector3(), view = new THREE.Vector3(), inv = new THREE.Matrix4(), Zaxis = new THREE.Vector3(0, 0, 1);
  const sway = new EarSprings();

  avatar.settled = loadModel().then((m) => {
    const pos = new THREE.BufferAttribute(m.pos.slice(), 3).setUsage(THREE.DynamicDrawUsage);
    const nor = new THREE.BufferAttribute(m.nor.slice(), 3).setUsage(THREE.DynamicDrawUsage);
    const hide = new THREE.BufferGeometry();
    const furry = new THREE.InstancedBufferGeometry();
    coats.push(furry);
    for (const g of [hide, furry]) {
      g.setIndex(g === hide ? m.index.clone() : furred(m));
      g.setAttribute("position", pos);
      g.setAttribute("normal", nor);
      g.setAttribute("_zone", m.zone);
    }
    hide.setAttribute("color", m.color);
    furry.setAttribute("_comb", m.comb);
    furry.setAttribute("rest", new THREE.BufferAttribute(m.pos, 3));
    furry.instanceCount = SHELLS[detail];
    const skin = new THREE.Mesh(hide, hideMaterial()), coat = new THREE.Mesh(furry, furMat);
    skin.frustumCulled = coat.frustumCulled = false;
    coat.renderOrder = 1; // after everything it sits on
    root.add(skin, coat);
    const P = pos.array as Float32Array, N = nor.array as Float32Array;
    rig = (s, lean) => {
      P.set(m.pos);
      N.set(m.nor);
      for (const k of m.morphs) {
        let w = s.get(k.name) ?? 0;
        if (k.name === "jawOpen") w = Math.min(1, w * 1.3);
        else if (k.name.startsWith("browDown")) w = Math.max(0, w - (s.get(k.name.replace("browDown", "mouthSmile")) ?? 0) * 0.7);
        else if (k.name.startsWith("mouthSmile")) w = 0.22 + 0.78 * w; // a friendly face at rest
        else if (k.name === "mouthPucker") w = Math.max(w, (s.get("mouthFunnel") ?? 0) * 0.8);
        if (w < 0.002) continue;
        for (let i = 0; i < k.idx.length; i++) {
          const v = k.idx[i];
          for (let q = 0; q < 3; q++) { P[v + q] += k.pos[i * 3 + q] * w; N[v + q] += k.nor[i * 3 + q] * w; }
        }
      }
      m.ears.forEach((e, side) => {
        const d = lean[side];
        for (let i = 0; i < e.idx.length; i++) { const v = e.idx[i], w = e.w[i]; P[v] += d.x * w; P[v + 1] += d.y * w; P[v + 2] += d.z * w; }
      });
      pos.needsUpdate = nor.needsUpdate = true;
    };
    rig(new Map(), [new THREE.Vector3(), new THREE.Vector3()]);
    avatar.ready = true;
  });
  return avatar;
}

/** Ear tips trail behind the head and settle: a damped spring driven by the tip's acceleration. */
class EarSprings {
  private last: (THREE.Vector3 | null)[] = [null, null];
  private vel = [new THREE.Vector3(), new THREE.Vector3()];
  private x = [new THREE.Vector3(), new THREE.Vector3()];
  private dx = [new THREE.Vector3(), new THREE.Vector3()];
  private inv = new THREE.Matrix4();
  step(head: THREE.Matrix4, dt: number): THREE.Vector3[] {
    if (dt <= 0) return this.x;
    this.inv.copy(head).invert();
    [1, -1].forEach((s, i) => {
      const tip = new THREE.Vector3(EAR_TIP.x * s, EAR_TIP.y, EAR_TIP.z).applyMatrix4(head), old = this.last[i];
      this.last[i] = tip;
      if (!old || old.distanceTo(tip) > 30) { this.vel[i].set(0, 0, 0); this.x[i].set(0, 0, 0); this.dx[i].set(0, 0, 0); return; }
      const v = tip.clone().sub(old).divideScalar(dt);
      const a = v.clone().sub(this.vel[i]).divideScalar(dt).clampLength(0, 1500);
      this.vel[i].copy(v);
      const push = a.applyMatrix3(new THREE.Matrix3().setFromMatrix4(this.inv)).multiplyScalar(-0.55);
      // Small steps keep the spring stable at low frame rates.
      const n = Math.ceil(dt / 0.008), h = dt / n;
      for (let k = 0; k < n; k++) {
        this.dx[i].addScaledVector(push, h).addScaledVector(this.x[i], -260 * h).multiplyScalar(Math.exp(-13 * h));
        this.x[i].addScaledVector(this.dx[i], h);
      }
      this.x[i].clampLength(0, 2.6);
      this.x[i].y = Math.min(0.3, this.x[i].y * 0.4);
    });
    return this.x;
  }
}
