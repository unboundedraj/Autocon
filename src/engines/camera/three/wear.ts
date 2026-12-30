// Things the cartoon people wear on top of their hair: a baseball cap and a cloth face mask. Also
// the poked-out tongue.
import * as THREE from "three";
import { SKULL_C, scalp } from "./hair";

const { lerp, smoothstep, degToRad } = THREE.MathUtils;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** A smooth sheet from a grid of points, `cols` across. */
function sheet(pts: THREE.Vector3[], cols: number, colours?: number[]) {
  const g = new THREE.BufferGeometry(), idx: number[] = [], rows = pts.length / cols;
  for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols - 1; i++) { const a = j * cols + i, b = a + cols; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts.flatMap((p) => p.toArray()), 3));
  if (colours) g.setAttribute("color", new THREE.Float32BufferAttribute(colours.flatMap((c) => [c, c, c]), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const fabric = (colour: string) => new THREE.MeshPhysicalMaterial({ color: colour, vertexColors: true, roughness: 0.82, sheen: 0.5, sheenRoughness: 0.5, sheenColor: new THREE.Color(colour).lerp(new THREE.Color("#ffffff"), 0.35), side: THREE.DoubleSide });

/** Six-panel cap with a curved brim and an embroidered lightning bolt. */
export function baseballCap(colour: string, badge?: string) {
  const g = new THREE.Group(), mat = fabric(colour), U = 180, H = 34;
  // Lower edge: above the brows in front, just over the ears, low at the back.
  const edge = (az: number) => lerp(lerp(24, 8, smoothstep(Math.abs(az), 25, 90)), -8, smoothstep(Math.abs(az), 90, 170));
  const lift = (az: number, k: number) => 1.25 + 1.7 * Math.sin(Math.min(1, k * 1.7) * Math.PI * 0.62) * (0.45 + 0.55 * Math.max(0, Math.cos(degToRad(az))));
  const dome: THREE.Vector3[] = [], tone: number[] = [];
  for (let j = -2; j <= H; j++) for (let i = 0; i <= U; i++) {
    const az = -180 + (i / U) * 360, k = Math.max(0, j) / H, seam = Math.abs(((az + 390) % 60) - 30) * Math.cos(degToRad(lerp(edge(az), 90, k)));
    const groove = Math.exp(-((seam / 0.9) ** 2)) * smoothstep(k, 0.02, 0.08) * (1 - k * 0.6);
    dome.push(scalp(az, lerp(edge(az), 90, k), lift(az, k) - 0.1 * groove - (j === -2 ? 1.2 : j === -1 ? 0.12 : 0)).add(V(0, j < 0 ? -0.12 : 0, 0)));
    tone.push(j < 0 ? 0.6 : 1 - 0.4 * groove);
  }
  g.add(new THREE.Mesh(sheet(dome, U + 1, tone), mat));
  const button = new THREE.Mesh(new THREE.SphereGeometry(0.75, 24, 16), new THREE.MeshPhysicalMaterial({ color: colour, roughness: 0.8 }));
  button.position.copy(scalp(0, 90, lift(0, 1) + 0.1));
  button.scale.y = 0.5;
  g.add(button);

  // Brim: one closed profile, out along the top, round the lip and back underneath.
  const B = 72, prof: [number, number][] = [];
  for (let k = 0; k <= 12; k++) prof.push([k / 12, 0.2]);
  for (let k = 1; k < 6; k++) prof.push([1 + 0.03 * Math.sin((k / 6) * Math.PI), 0.2 * Math.cos((k / 6) * Math.PI)]);
  for (let k = 12; k >= 0; k--) prof.push([k / 12, -0.2]);
  const brim: THREE.Vector3[] = [], btone: number[] = [];
  for (const [out, up] of prof) for (let i = 0; i <= B; i++) {
    const w = -1 + (i / B) * 2, az = w * 58, root = scalp(az, edge(az) + 1.5, 0.9), len = 7.4 * Math.max(0, 1 - w * w) ** 0.55;
    const p = root.add(V(w * 0.7 * out, 0, len * out));
    p.y += 0.25 + up - 0.9 * out * out * (1 - w * w) - 0.011 * p.x * p.x * out;
    brim.push(p);
    btone.push((up < -0.1 ? 0.62 : 1) * (1 - 0.3 * Math.exp(-((out / 0.06) ** 2))) * (1 - 0.22 * Math.max(0, Math.sin(out * 34)) ** 8));
  }
  g.add(new THREE.Mesh(sheet(brim, B + 1, btone), mat));

  if (badge) {
  const bolt = new THREE.Shape([[0.55, 2.0], [-1.3, -0.35], [-0.15, -0.35], [-0.6, -2.0], [1.3, 0.45], [0.12, 0.45]].map(([x, y]) => new THREE.Vector2(x, y)));
  const mark = new THREE.Mesh(new THREE.ExtrudeGeometry(bolt, { depth: 0.2, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.12, bevelSegments: 3 }), new THREE.MeshPhysicalMaterial({ color: badge, roughness: 0.6 }));
  const el = 41, k = (el - edge(0)) / (90 - edge(0)), at = scalp(0, el, lift(0, k) - 0.12);
  mark.scale.setScalar(1.3);
  mark.position.copy(at);
  mark.lookAt(at.clone().add(scalp(0, el, lift(0, k) + 1).sub(scalp(0, el, lift(0, k)))));
  g.add(mark);
  }
  // Worn a touch to one side
  const turned = new THREE.Group(), pivot = new THREE.Group();
  g.position.copy(SKULL_C).negate();
  pivot.add(g);
  pivot.rotation.y = 0.12;
  pivot.position.copy(SKULL_C);
  turned.add(pivot);
  return turned;
}

/** A fitted cloth mask, stretched like a skin over the nose, cheeks and chin of this head. */
export function clothMask(head: ArrayLike<number>, colour: string) {
  const C = V(0, -3.5, 0.5), N = 61, M = 61, A = 78, E = 84;
  // How far the head reaches in each direction from a point behind the mouth...
  const reach = new Float32Array(N * M);
  for (let i = 0; i < head.length; i += 3) {
    const d = V(head[i], head[i + 1], head[i + 2]).sub(C), r = d.length(), az = THREE.MathUtils.radToDeg(Math.atan2(d.x, d.z)), el = THREE.MathUtils.radToDeg(Math.asin(d.y / r));
    const x = ((az + A) / (2 * A)) * (N - 1), y = ((el + E) / (E + 36)) * (M - 1);
    for (let q = Math.max(0, Math.round(y) - 1); q <= Math.min(M - 1, Math.round(y) + 1); q++) for (let p = Math.max(0, Math.round(x) - 1); p <= Math.min(N - 1, Math.round(x) + 1); p++) reach[q * N + p] = Math.max(reach[q * N + p], r);
  }
  // ...then pull the cloth taut across the hollows.
  let r = reach.slice();
  for (let n = 0; n < 90; n++) {
    const next = r.slice();
    for (let q = 0; q < M; q++) for (let p = 0; p < N; p++) {
      const at = (a: number, b: number) => r[Math.min(M - 1, Math.max(0, b)) * N + Math.min(N - 1, Math.max(0, a))];
      next[q * N + p] = Math.max(reach[q * N + p], (at(p - 1, q) + at(p + 1, q) + at(p, q - 1) + at(p, q + 1)) / 4);
    }
    r = next;
  }
  // Ease the last bumps out, staying clear of the skin.
  for (let n = 0; n < 6; n++) {
    const next = r.slice();
    for (let q = 1; q < M - 1; q++) for (let p = 1; p < N - 1; p++) next[q * N + p] = (r[q * N + p - 1] + r[q * N + p + 1] + r[(q - 1) * N + p] + r[(q + 1) * N + p]) / 4;
    r = next;
  }
  const radius = (az: number, el: number) => {
    const x = Math.min(N - 1.001, Math.max(0, ((az + A) / (2 * A)) * (N - 1))), y = Math.min(M - 1.001, Math.max(0, ((el + E) / (E + 36)) * (M - 1)));
    const p = Math.floor(x), q = Math.floor(y), fx = x - p, fy = y - q;
    return lerp(lerp(r[q * N + p], r[q * N + p + 1], fx), lerp(r[(q + 1) * N + p], r[(q + 1) * N + p + 1], fx), fy);
  };
  const U = 96, H = 64, pts: THREE.Vector3[] = [], tone: number[] = [];
  const point = (u: number, v: number, off: number) => {
    const az = u * 74, side = Math.abs(u), top = 18 + 6 * Math.exp(-((az / 15) ** 2)), low = -24 - 46 * Math.max(0, 1 - side ** 2.4);
    const el = lerp(top, low, v), a = degToRad(az), e = degToRad(el), fold = 0.4 * (1 - 0.7 * v) * Math.exp(-((az / 3.2) ** 2));
    return C.clone().addScaledVector(V(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)), radius(az, el) + 0.72 + fold + off);
  };
  for (let j = -2; j <= H + 2; j++) for (let i = -2; i <= U + 2; i++) {
    const u = -1 + (2 * Math.min(U, Math.max(0, i))) / U, v = Math.min(H, Math.max(0, j)) / H;
    const over = Math.max(-i, i - U, -j, j - H); // the hem turns in and back toward the skin
    pts.push(point(u, v, over > 1 ? -0.95 : over > 0 ? -0.14 : 0));
    const hem = Math.min(v * 15, (1 - v) * 15, (1 - Math.abs(u)) * 13);
    tone.push(1 - 0.16 * Math.exp(-(((hem - 0.75) / 0.14) ** 2)) - 0.12 * Math.exp(-(((Math.abs(u) - 0.012) / 0.006) ** 2)));
  }
  const geo = sheet(pts, U + 5, tone), drop = new Float32Array(pts.length * 3);
  // The chin takes the cloth down with it.
  pts.forEach((p, i) => { drop[i * 3 + 1] = -2.1 * smoothstep(-p.y, 3.2, 8.3) * smoothstep(p.z, -4, 3); });
  geo.morphAttributes.position = [new THREE.BufferAttribute(drop, 3)];
  geo.morphTargetsRelative = true;
  const mat = fabric(colour), cloth = new THREE.Mesh(geo, mat), group = new THREE.Group();
  cloth.frustumCulled = false;
  group.add(cloth);
  const band = new THREE.MeshPhysicalMaterial({ color: colour, roughness: 0.8 });
  for (const s of [1, -1]) {
    const loop = [point(s * 0.97, 0.06, 0.05), V(s * 10.4, 1.6, 0.6), V(s * 10.9, 3.0, -2.2), V(s * 10.6, 0.8, -5.0), V(s * 9.9, -2.2, -3.2), point(s * 0.97, 0.9, 0.05)];
    group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(loop), 60, 0.17, 10), band));
  }
  return { group, cloth };
}

/** A tongue that lolls over the lower lip. `set` takes how far out it is and the height of the lip. */
export function pokedTongue() {
  const L = 28, R = 22, pos = new THREE.BufferAttribute(new Float32Array((L + 1) * (R + 1) * 3), 3), idx: number[] = [];
  for (let j = 0; j < L; j++) for (let i = 0; i < R; i++) { const a = j * (R + 1) + i, b = a + R + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", pos);
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ color: "#d9606c", roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.3, side: THREE.DoubleSide }));
  mesh.frustumCulled = false;
  let last = [-1, 0];
  const set = (out: number, lip: number) => {
    if (Math.abs(out - last[0]) + Math.abs(lip - last[1]) < 0.004) return;
    last = [out, lip];
    const curve = new THREE.CatmullRomCurve3([V(0, lip - 0.2, 4.5), V(0, lip + 0.35, lerp(5.5, 7.6, out)), V(0, lip + 0.35, lerp(6.2, 9.2, out)), V(0, lip - 0.75 * out, lerp(6.6, 10.3, out)), V(0, lip - 2.9 * out, lerp(7, 10.35, out))]);
    const p = V(0, 0, 0), t = V(0, 0, 0);
    for (let j = 0; j <= L; j++) {
      const k = j / L;
      curve.getPoint(k, p);
      curve.getTangent(k, t);
      const tip = Math.sqrt(Math.max(0, 1 - Math.max(0, (k - 0.72) / 0.28) ** 2)), w = 1.62 * tip, h = 0.48 * tip;
      for (let i = 0; i <= R; i++) {
        const a = (i / R) * Math.PI * 2, c = Math.cos(a), n = Math.sin(a), groove = n > 0 ? 0.2 * tip * Math.exp(-((c / 0.22) ** 2)) : 0, q = n * h - groove;
        pos.setXYZ(j * (R + 1) + i, c * w, p.y + t.z * q, p.z - t.y * q);
      }
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  };
  return { mesh, set };
}
