// The privacy hood: covers hair, ears and the sides of the head.
// Its opening is lofted from the mask's own live outline, so the two always meet in one clean
// curve, finished with a rolled edge, whatever the jaw or head does.
// Canonical face space: centimetres, +y up, +z toward the camera,
// nose tip ≈ (0, -1.1, 7.5), forehead ≈ (0, 8.3, 4.5), chin ≈ (0, -9.4, 4.3), face sides ≈ (±7.7, 0.7, -2.4).
import * as THREE from "three";

const AROUND = 144; // points around the opening (plus one to close the texture seam)
const ROLL = 11; // rings that form the rolled edge
const SHELL = 22; // rings from the edge to the back of the head
const RINGS = ROLL + SHELL;
const ROLL_R = 0.62;
const C = new THREE.Vector3(0, 3.2, -3.6); // skull ellipsoid
const R = new THREE.Vector3(11.5, 13.9, 11.6); // roomy at the ears: real lenses are narrower than the assumed one

const ease = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class Hood {
  readonly mesh: THREE.Mesh;
  private pos = new Float32Array((AROUND + 1) * RINGS * 3);
  private loop: THREE.Vector3[] = Array.from({ length: AROUND }, () => new THREE.Vector3());

  constructor(material: THREE.Material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    const uv = new Float32Array((AROUND + 1) * RINGS * 2), idx: number[] = [];
    for (let j = 0; j < RINGS; j++) for (let i = 0; i <= AROUND; i++) {
      uv.set([i / AROUND, j < ROLL ? (j / ROLL) * 0.12 : 0.12 + ((j - ROLL) / SHELL) * 0.88], (j * (AROUND + 1) + i) * 2);
      if (i < AROUND && j < RINGS - 1) {
        const a = j * (AROUND + 1) + i, b = a + AROUND + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    material.side = THREE.DoubleSide;
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
  }

  /** `edge`: the mask outline in head space, in order, starting at the forehead. */
  update(edge: THREE.Vector3[]) {
    const n = edge.length;
    const mid = new THREE.Vector3();
    edge.forEach((p) => mid.addScaledVector(p, 1 / n));
    // Resample as a smooth closed curve, then relax it to iron out the mesh's corners.
    for (let i = 0; i < AROUND; i++) {
      const f = (i / AROUND) * n, k = Math.floor(f), t = f - k;
      const [a, b, c, d] = [edge[(k + n - 1) % n], edge[k % n], edge[(k + 1) % n], edge[(k + 2) % n]];
      for (const ax of ["x", "y", "z"] as const) {
        this.loop[i][ax] = 0.5 * (2 * b[ax] + (c[ax] - a[ax]) * t + (2 * a[ax] - 5 * b[ax] + 4 * c[ax] - d[ax]) * t * t + (3 * b[ax] - a[ax] - 3 * c[ax] + d[ax]) * t * t * t);
      }
    }
    for (let pass = 0; pass < 6; pass++) {
      const old = this.loop.map((v) => v.clone());
      this.loop.forEach((v, i) => v.multiplyScalar(0.5).addScaledVector(old[(i + AROUND - 1) % AROUND], 0.25).addScaledVector(old[(i + 1) % AROUND], 0.25));
    }
    const put = (j: number, i: number, v: THREE.Vector3) => {
      v.toArray(this.pos, (j * (AROUND + 1) + i) * 3);
      if (i === 0) v.toArray(this.pos, (j * (AROUND + 1) + AROUND) * 3);
    };
    const tan = new THREE.Vector3(), up = new THREE.Vector3(), out = new THREE.Vector3(), v = new THREE.Vector3(), d = new THREE.Vector3();
    for (let i = 0; i < AROUND; i++) {
      // Slightly inside the mask's rim, so the roll sits on top of it.
      const p = v.copy(this.loop[i]).sub(mid).multiplyScalar(0.985).add(mid).clone();
      tan.subVectors(this.loop[(i + 1) % AROUND], this.loop[(i + AROUND - 1) % AROUND]).normalize();
      up.subVectors(p, C).divide(R).divide(R).normalize(); // away from the skull
      up.addScaledVector(tan, -up.dot(tan)).normalize();
      out.crossVectors(tan, up).normalize(); // along the cloth, away from the face
      if (out.dot(d.subVectors(p, mid)) < 0) out.negate();
      for (let j = 0; j < ROLL; j++) {
        const a = Math.PI * (-0.25 + (1.3 * j) / (ROLL - 1));
        put(j, i, d.copy(p).addScaledVector(out, -Math.cos(a) * ROLL_R).addScaledVector(up, Math.sin(a) * ROLL_R));
      }
      // Cloth from under the roll to the back of the skull.
      const s0 = d.copy(p).addScaledVector(out, ROLL_R * 0.95).addScaledVector(up, -ROLL_R * 0.35).sub(C).divide(R).clone();
      const rho = s0.length(), phi = Math.atan2(s0.y, s0.x), a0 = Math.acos(THREE.MathUtils.clamp(s0.z / rho, -1, 1));
      for (let j = 0; j < SHELL; j++) {
        const s = j / (SHELL - 1), a = a0 + (Math.PI - a0) * s;
        // Gathers where the cloth is pulled in by the edge, fading out over the crown.
        const pleat = Math.sin(phi * 23 + Math.sin(phi * 5) * 1.7) * 0.004 * ease(0, 0.04, s) * (1 - ease(0.04, 0.2, s));
        const r = THREE.MathUtils.lerp(rho, 1, ease(0, 0.14, s)) + pleat;
        put(ROLL + j, i, d.set(Math.sin(a) * Math.cos(phi), Math.sin(a) * Math.sin(phi), Math.cos(a)).multiplyScalar(r).multiply(R).add(C));
      }
    }
    const g = this.mesh.geometry;
    g.getAttribute("position").needsUpdate = true;
    g.computeVertexNormals();
    // Match normals across the texture seam.
    const nm = g.getAttribute("normal") as THREE.BufferAttribute;
    for (let j = 0; j < RINGS; j++) {
      const a = j * (AROUND + 1), b = a + AROUND;
      d.fromBufferAttribute(nm, a).add(v.fromBufferAttribute(nm, b)).normalize();
      nm.setXYZ(a, d.x, d.y, d.z);
      nm.setXYZ(b, d.x, d.y, d.z);
    }
  }
}
