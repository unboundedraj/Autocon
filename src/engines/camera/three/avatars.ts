// Animated character heads, in the spirit of Memoji / Animoji: a stylised 3D head locked to
// your head pose that blinks, looks around, raises its brows, smiles and opens its mouth with you.
//
// Canonical face space (cm, +y up, +z toward the camera, +x = the subject's left):
// nose tip ≈ (0, -1.1, 7.5), forehead ≈ (0, 8.3, 4.5), chin ≈ (0, -9.4, 4.3), face sides ≈ (±7.7, 0.7, -2.4).
// Every head is a closed shape that encloses all of those, so the real face is never visible.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { Expression } from "../vision";

export type Avatar = { root: THREE.Object3D; update: (e: Expression, t: number) => void };

const Z = new THREE.Vector3(0, 0, 1);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Smooths expression jitter between frames. */
class Smoother {
  private s: Expression | null = null;
  next(e: Expression, k = 0.45): Expression {
    if (!this.s) return (this.s = { ...e });
    const s = this.s;
    for (const key of Object.keys(e) as (keyof Expression)[]) s[key] += (e[key] - s[key]) * k;
    return s;
  }
}

/** Raw blink scores sit around 0.4-0.8 for shut eyes; remap to a crisp 0..1. */
const lid = (b: number) => smoothstep(0.3, 0.62, b);

// ------------------------------------------------------------------ head shape

type Ellipsoid = { c: THREE.Vector3; r: THREE.Vector3 };

/** Front surface z of the ellipsoid at (x, y). */
function surfZ(h: Ellipsoid, x: number, y: number) {
  const u = (x - h.c.x) / h.r.x, v = (y - h.c.y) / h.r.y;
  return h.c.z + h.r.z * Math.sqrt(Math.max(0, 1 - u * u - v * v));
}
function surfNormal(h: Ellipsoid, x: number, y: number) {
  const z = surfZ(h, x, y);
  return new THREE.Vector3((x - h.c.x) / h.r.x ** 2, (y - h.c.y) / h.r.y ** 2, (z - h.c.z) / h.r.z ** 2).normalize();
}
/** Place an object on the head surface, facing outward; `sink` pushes it in along the normal. */
function place(o: THREE.Object3D, h: Ellipsoid, x: number, y: number, sink = 0, faceForward = 0) {
  const n = surfNormal(h, x, y).lerp(Z, faceForward).normalize();
  o.position.set(x, y, surfZ(h, x, y)).addScaledVector(n, -sink);
  o.quaternion.setFromUnitVectors(Z, n);
  return o;
}

function headMesh(h: Ellipsoid, mat: THREE.Material, deform?: (p: THREE.Vector3) => void, seg = 128) {
  const g = new THREE.SphereGeometry(1, seg, Math.round(seg * 0.75));
  const pos = g.getAttribute("position");
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.set(pos.getX(i), pos.getY(i), pos.getZ(i)).multiply(h.r).add(h.c);
    deform?.(p);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}

// ------------------------------------------------------------------ textures

function canvasTex(w: number, h: number, draw: (x: CanvasRenderingContext2D) => void, color = true) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const rand = (n: number) => {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
};

/** Fine fur / skin grain for a bump map. */
const grain = (strength = 0.5) =>
  canvasTex(1024, 512, (x) => {
    x.fillStyle = "#808080";
    x.fillRect(0, 0, 1024, 512);
    for (let k = 0; k < 26000; k++) {
      const v = rand(k) < 0.5 ? 255 : 0;
      x.fillStyle = `rgba(${v},${v},${v},${0.12 * strength})`;
      const px = rand(k + 1) * 1024, py = rand(k + 2) * 512;
      x.fillRect(px, py, 1.5, 3 + rand(k + 3) * 4);
    }
  }, false);

/** Skin/fur colour map with optional painting in head UV space (front centre at u = 0.25, v = 0.5). */
const skinMap = (base: string, paint?: (x: CanvasRenderingContext2D) => void) =>
  canvasTex(1024, 512, (x) => {
    x.fillStyle = base;
    x.fillRect(0, 0, 1024, 512);
    for (let k = 0; k < 9000; k++) {
      x.fillStyle = rand(k + 50) < 0.5 ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.05)";
      x.fillRect(rand(k + 51) * 1024, rand(k + 52) * 512, 2, 2);
    }
    paint?.(x);
  });

function skin(color: string, o: { sheen?: string; map?: THREE.Texture; bump?: number; rough?: number; clearcoat?: number } = {}) {
  return new THREE.MeshPhysicalMaterial({
    color: o.map ? "#ffffff" : color,
    map: o.map ?? null,
    roughness: o.rough ?? 0.62,
    sheen: o.sheen ? 1 : 0,
    sheenRoughness: 0.45,
    sheenColor: new THREE.Color(o.sheen ?? "#ffffff"),
    bumpMap: o.bump ? grain() : null,
    bumpScale: o.bump ?? 0,
    clearcoat: o.clearcoat ?? 0,
    clearcoatRoughness: 0.4,
  });
}

/** Eyeball texture on the sphere's UVs: sclera with an iris and pupil at the front (u = 0.25). */
function eyeTex(iris: string, irisDark: string) {
  return canvasTex(1024, 512, (x) => {
    const sg = x.createLinearGradient(0, 0, 1024, 0);
    sg.addColorStop(0, "#d9dde3"); sg.addColorStop(0.25, "#ffffff"); sg.addColorStop(0.5, "#d9dde3"); sg.addColorStop(1, "#c8ccd2");
    x.fillStyle = sg;
    x.fillRect(0, 0, 1024, 512);
    const cx = 256, cy = 256, R = 96;
    const g = x.createRadialGradient(cx, cy, 10, cx, cy, R);
    g.addColorStop(0, irisDark); g.addColorStop(0.45, iris); g.addColorStop(0.85, irisDark); g.addColorStop(1, "#0b0b10");
    x.fillStyle = g;
    x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.fill();
    // Radial fibres
    x.strokeStyle = "rgba(255,255,255,0.18)";
    x.lineWidth = 2;
    for (let k = 0; k < 60; k++) {
      const a = (k / 60) * Math.PI * 2;
      x.beginPath(); x.moveTo(cx + Math.cos(a) * 42, cy + Math.sin(a) * 42); x.lineTo(cx + Math.cos(a) * (R - 12), cy + Math.sin(a) * (R - 12)); x.stroke();
    }
    x.fillStyle = "#050507";
    x.beginPath(); x.arc(cx, cy, 40, 0, Math.PI * 2); x.fill();
  });
}

// ------------------------------------------------------------------ parts

type Eye = { group: THREE.Group; set: (blink: number, lookX: number, lookY: number, squint: number) => void };

/** A glossy eye with an iris that follows your gaze and skin lids that blink. */
function makeEye(r: number, iris: string, irisDark: string, lidMat: THREE.Material, side: 1 | -1): Eye {
  const group = new THREE.Group();
  const ballPivot = new THREE.Group();
  const ball = new THREE.Mesh(
    new THREE.SphereGeometry(r, 48, 32),
    new THREE.MeshPhysicalMaterial({ map: eyeTex(iris, irisDark), roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.03 }),
  );
  ballPivot.add(ball);
  const glint = new THREE.Mesh(new THREE.SphereGeometry(r * 0.16, 16, 12), new THREE.MeshBasicMaterial({ color: "#ffffff" }));
  glint.position.set(-side * r * 0.28 + r * 0.1, r * 0.36, r * 0.93);
  glint.scale.set(1, 1, 0.35);
  const upper = new THREE.Mesh(new THREE.SphereGeometry(r * 1.07, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), lidMat);
  const lower = new THREE.Mesh(new THREE.SphereGeometry(r * 1.06, 48, 24, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), lidMat);
  group.add(ballPivot, glint, upper, lower);
  return {
    group,
    set: (blink, lookX, lookY, squint) => {
      ballPivot.rotation.set(-lookY * 0.35, lookX * 0.45, 0);
      // Wide open by default (big, friendly eyes); smiles only narrow them slightly.
      upper.rotation.x = lerp(-1.0, 1.62, Math.max(blink, smoothstep(0.45, 1, squint) * 0.3));
      lower.rotation.x = lerp(0.95, 0.35, Math.max(smoothstep(0.4, 1, squint) * 0.6, blink * 0.4));
      glint.visible = blink < 0.6;
    },
  };
}

/** Animated mouth: a curved opening on the head surface with teeth and a tongue inside. */
function makeMouth(h: Ellipsoid, y0: number, w: number, o: { tongue?: string; teeth?: boolean; inside?: string; lip?: string } = {}) {
  const tex = canvasTex(512, 512, (x) => {
    const g = x.createRadialGradient(256, 256, 20, 256, 256, 300);
    g.addColorStop(0, "#14050a"); g.addColorStop(1, o.inside ?? "#5a1622");
    x.fillStyle = g;
    x.fillRect(0, 0, 512, 512);
    if (o.teeth !== false) {
      x.fillStyle = "#f6f2e8";
      x.beginPath(); x.roundRect(90, 0, 332, 92, 30); x.fill();
      x.strokeStyle = "rgba(150,140,120,0.5)"; x.lineWidth = 3;
      for (let k = 1; k < 6; k++) { x.beginPath(); x.moveTo(90 + (332 * k) / 6, 0); x.lineTo(90 + (332 * k) / 6, 80); x.stroke(); }
    }
    const tg = x.createRadialGradient(256, 470, 10, 256, 470, 230);
    tg.addColorStop(0, o.tongue ?? "#f0788a"); tg.addColorStop(0.75, o.tongue ?? "#d94f66"); tg.addColorStop(1, "#5a1622");
    x.fillStyle = tg;
    x.beginPath(); x.ellipse(256, 512, 200, 210, 0, Math.PI, 0); x.fill();
    x.strokeStyle = "rgba(90,15,30,0.5)"; x.lineWidth = 6;
    x.beginPath(); x.moveTo(256, 330); x.lineTo(256, 512); x.stroke();
  });
  const geo = new THREE.CircleGeometry(1, 64);
  const base = (geo.getAttribute("position").array as Float32Array).slice();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, side: THREE.DoubleSide }));
  let lip: THREE.Mesh | null = null;
  let lipBase: Float32Array | null = null;
  if (o.lip) {
    const lg = new THREE.RingGeometry(1, 1.28, 64, 1);
    lipBase = (lg.getAttribute("position").array as Float32Array).slice();
    lip = new THREE.Mesh(lg, new THREE.MeshPhysicalMaterial({ color: o.lip, roughness: 0.35, clearcoat: 0.6, side: THREE.DoubleSide }));
  }
  const group = new THREE.Group();
  group.add(mesh);
  if (lip) group.add(lip);
  const shape = (arr: Float32Array, src: Float32Array, pos: THREE.BufferAttribute, sx: number, hh: number, curve: number, off: number) => {
    for (let i = 0; i < pos.count; i++) {
      const bx = src[i * 3], by = src[i * 3 + 1];
      const x = bx * sx;
      // Opens mostly downward; corners lift with a smile.
      const y = y0 + (by > 0 ? by * hh * 0.35 : by * hh) + curve * (x / sx) ** 2 * sx;
      arr[i * 3] = x;
      arr[i * 3 + 1] = y;
      arr[i * 3 + 2] = surfZ(h, x, y) + off;
    }
    pos.needsUpdate = true;
  };
  return {
    group,
    set: (e: Expression) => {
      const sx = w * (1 + e.smile * 0.35 - e.pucker * 0.45);
      const hh = 0.16 + e.jaw * w * 1.15 + e.pucker * 0.4;
      const curve = (e.smile - e.frown * 0.8) * 0.22 * (1 - e.jaw * 0.6);
      const pos = geo.getAttribute("position") as THREE.BufferAttribute;
      shape(pos.array as Float32Array, base, pos, sx, hh, curve, 0.12);
      if (lip && lipBase) {
        const lp = lip.geometry.getAttribute("position") as THREE.BufferAttribute;
        shape(lp.array as Float32Array, lipBase, lp, sx, hh, curve, 0.2);
        lip.geometry.computeVertexNormals();
      }
    },
  };
}

function brow(len: number, thick: number, mat: THREE.Material) {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(thick, len, 6, 16), mat);
  m.rotation.z = Math.PI / 2;
  m.scale.set(1, 1, 0.55);
  const pivot = new THREE.Group();
  pivot.add(m);
  return pivot;
}

function blush(color = "#ff6b8a") {
  const tex = canvasTex(128, 128, (x) => {
    const g = x.createRadialGradient(64, 64, 4, 64, 64, 62);
    g.addColorStop(0, color); g.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = g;
    x.fillRect(0, 0, 128, 128);
  });
  return new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.55, depthWrite: false });
}

function addBlush(root: THREE.Object3D, h: Ellipsoid, x: number, y: number, size: number, color?: string) {
  const mat = blush(color);
  for (const s of [-1, 1]) {
    const m = new THREE.Mesh(new THREE.CircleGeometry(size, 32), mat);
    place(m, h, s * x, y, -0.08);
    m.scale.y = 0.7;
    root.add(m);
  }
}

/** Shared face rig for animal heads: two eyes, optional brows, mouth, smoothing. */
function faceRig(root: THREE.Group, h: Ellipsoid, o: {
  eyeX: number; eyeY: number; eyeR: number; iris: string; irisDark: string; lidMat: THREE.Material;
  mouthY: number; mouthW: number; mouth?: Parameters<typeof makeMouth>[3];
  brows?: { mat: THREE.Material; len: number; thick: number; y: number };
}) {
  const eyes = ([1, -1] as const).map((s) => {
    const e = makeEye(o.eyeR, o.iris, o.irisDark, o.lidMat, s);
    place(e.group, h, s * o.eyeX, o.eyeY, o.eyeR * 0.42, 0.55);
    root.add(e.group);
    return e;
  });
  const mouth = makeMouth(h, o.mouthY, o.mouthW, o.mouth);
  root.add(mouth.group);
  const brows = o.brows
    ? ([1, -1] as const).map((s) => {
        const b = brow(o.brows!.len, o.brows!.thick, o.brows!.mat);
        place(b, h, s * o.eyeX, o.brows!.y, -0.2, 0.3);
        b.userData.base = b.position.clone();
        b.userData.side = s;
        root.add(b);
        return b;
      })
    : [];
  const sm = new Smoother();
  return (raw: Expression) => {
    const e = sm.next(raw);
    eyes[0].set(lid(e.blinkL), e.lookX, e.lookY, e.squint);
    eyes[1].set(lid(e.blinkR), e.lookX, e.lookY, e.squint);
    mouth.set(e);
    for (const b of brows) {
      const base = b.userData.base as THREE.Vector3;
      b.position.copy(base).add(new THREE.Vector3(0, e.browUp * 1.3 - e.browDown * 0.7, 0));
      b.rotation.z = (b.userData.side as number) * (e.browDown * 0.35 - e.browUp * 0.15);
    }
    return e;
  };
}

// ------------------------------------------------------------------ characters

function kitty(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 2.0, -1.8), r: new THREE.Vector3(12.8, 13.4, 12.4) };
  const map = skinMap("#f2a24a", (x) => {
    // Tabby stripes on the forehead and cheeks
    x.fillStyle = "rgba(170,85,20,0.75)";
    for (const dx of [-28, 0, 28]) { x.beginPath(); x.ellipse(256 + dx, 70, 9, 46, 0, 0, Math.PI * 2); x.fill(); }
    for (const s of [-1, 1]) for (let k = 0; k < 3; k++) { x.beginPath(); x.ellipse(256 + s * (125 + k * 10), 250 + k * 22, 26, 6, s * 0.2, 0, Math.PI * 2); x.fill(); }
    // Cream muzzle and chin
    const g = x.createRadialGradient(256, 330, 10, 256, 330, 95);
    g.addColorStop(0, "#fff4e2"); g.addColorStop(0.7, "#fbe3c4"); g.addColorStop(1, "rgba(251,227,196,0)");
    x.fillStyle = g;
    x.beginPath(); x.ellipse(256, 330, 110, 95, 0, 0, Math.PI * 2); x.fill();
  });
  const fur = skin("#f2a24a", { map, sheen: "#ffd9a8", bump: 0.35, rough: 0.75 });
  root.add(headMesh(h, fur, (p) => { if (p.y < h.c.y) p.x *= 1 + 0.09 * clamp01((h.c.y - p.y) / h.r.y); }));
  const cream = skin("#fff1dc", { sheen: "#ffffff", bump: 0.25, rough: 0.8 });
  for (const s of [-1, 1]) {
    const pad = new THREE.Mesh(new THREE.SphereGeometry(2.3, 32, 24), cream);
    place(pad, h, s * 1.95, -2.1, 1.0);
    pad.scale.set(1, 0.85, 0.8);
    root.add(pad);
    for (let k = 0; k < 3; k++) {
      const wsk = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.03, 6.5, 6), new THREE.MeshStandardMaterial({ color: "#fffaf0", roughness: 0.4 }));
      wsk.position.copy(pad.position).add(new THREE.Vector3(s * 4.2, 0.6 - k * 0.6, 1.2));
      wsk.rotation.z = Math.PI / 2 + s * (0.15 - k * 0.15);
      wsk.rotation.y = -s * 0.3;
      root.add(wsk);
    }
  }
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), skin("#f47a95", { rough: 0.3, clearcoat: 0.8 }));
  place(nose, h, 0, -0.4, -1.2);
  nose.scale.set(1.15, 0.75, 0.75);
  root.add(nose);
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(3.6, 6, 32), fur);
    ear.position.set(s * 7.6, 13.0, -2.6);
    ear.rotation.z = -s * 0.42;
    ear.scale.z = 0.55;
    const inner = new THREE.Mesh(new THREE.ConeGeometry(2.4, 4.2, 32), skin("#f9a8b8", { sheen: "#ffe4ea", rough: 0.7 }));
    inner.position.set(0, -0.4, 1.0);
    inner.scale.z = 0.4;
    ear.add(inner);
    root.add(ear);
  }
  addBlush(root, h, 6.4, -1.6, 1.9);
  const rig = faceRig(root, h, {
    eyeX: 4.4, eyeY: 3.4, eyeR: 2.9, iris: "#7ccf5a", irisDark: "#2f6b1f", lidMat: fur,
    mouthY: -4.7, mouthW: 1.7, mouth: { tongue: "#f58ca0" },
  });
  return { root, update: (e) => void rig(e) };
}

function panda(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 1.0, -1.6), r: new THREE.Vector3(13.2, 12.6, 12.3) };
  const white = skin("#f7f7f4", { sheen: "#ffffff", bump: 0.3, rough: 0.8 });
  const black = skin("#1b1b1f", { sheen: "#6b7280", bump: 0.3, rough: 0.8 });
  root.add(headMesh(h, white, (p) => { if (p.y < h.c.y) p.x *= 1 + 0.07 * clamp01((h.c.y - p.y) / h.r.y); }));
  for (const s of [-1, 1]) {
    const patch = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), black);
    place(patch, h, s * 4.6, 2.6, 0.6);
    patch.scale.set(3.4, 4.3, 1.0);
    patch.rotateZ(s * 0.55);
    root.add(patch);
    const ear = new THREE.Mesh(new THREE.SphereGeometry(3.7, 32, 24), black);
    ear.position.set(s * 8.8, 10.4, -3);
    ear.scale.set(1, 1, 0.6);
    root.add(ear);
  }
  const muzzle = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 30), white);
  place(muzzle, h, 0, -3.2, 1.4);
  muzzle.scale.set(5.2, 3.6, 2.4);
  root.add(muzzle);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), skin("#111114", { rough: 0.25, clearcoat: 1 }));
  nose.position.set(0, -1.6, surfZ(h, 0, -1.6) + 0.9);
  nose.scale.set(1.5, 0.95, 0.8);
  root.add(nose);
  addBlush(root, h, 7, -2.2, 1.7);
  const rig = faceRig(root, h, {
    eyeX: 4.6, eyeY: 2.9, eyeR: 2.4, iris: "#6b4a2e", irisDark: "#2a1a0e", lidMat: black,
    mouthY: -5.6, mouthW: 1.6, mouth: { tongue: "#f58ca0" },
  });
  return { root, update: (e) => void rig(e) };
}

function puppy(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 2.0, -1.8), r: new THREE.Vector3(12.6, 13.6, 12.4) };
  const map = skinMap("#c98d52", (x) => {
    const g = x.createRadialGradient(300, 175, 5, 300, 175, 70);
    g.addColorStop(0, "#7a4a22"); g.addColorStop(1, "rgba(122,74,34,0)");
    x.fillStyle = g;
    x.beginPath(); x.arc(300, 175, 70, 0, Math.PI * 2); x.fill();
  });
  const fur = skin("#c98d52", { map, sheen: "#f5d1a8", bump: 0.4, rough: 0.78 });
  root.add(headMesh(h, fur));
  const cream = skin("#f6e3c8", { sheen: "#ffffff", bump: 0.3, rough: 0.8 });
  const muzzle = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 30), cream);
  place(muzzle, h, 0, -3.3, 2.0);
  muzzle.scale.set(5.8, 4.2, 3.4);
  root.add(muzzle);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), skin("#1a1412", { rough: 0.2, clearcoat: 1 }));
  nose.position.set(0, -1.3, surfZ(h, 0, -1.3) + 2.0);
  nose.scale.set(1.8, 1.25, 1.1);
  root.add(nose);
  const earMat = skin("#6b3f1d", { sheen: "#c08457", bump: 0.4, rough: 0.8 });
  const ears = ([-1, 1] as const).map((s) => {
    const pivot = new THREE.Group();
    pivot.position.set(s * 9.6, 9.4, -2);
    const ear = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), earMat);
    ear.scale.set(2.8, 6.4, 1.2);
    ear.position.set(s * 1.2, -5, 0);
    pivot.add(ear);
    pivot.rotation.z = s * 0.25;
    root.add(pivot);
    return pivot;
  });
  addBlush(root, h, 6.8, -2, 1.8);
  const rig = faceRig(root, h, {
    eyeX: 4.4, eyeY: 3.2, eyeR: 2.6, iris: "#8a5a2b", irisDark: "#2d1a0c", lidMat: fur,
    mouthY: -6.2, mouthW: 1.8, mouth: { tongue: "#f06a86" },
    brows: { mat: earMat, len: 2.2, thick: 0.38, y: 6.6 },
  });
  return {
    root,
    update: (raw, t) => {
      const e = rig(raw);
      // Ears perk up with raised brows and sway a little.
      ears.forEach((p, i) => (p.rotation.z = (i ? 1 : -1) * (0.25 - e.browUp * 0.35) + Math.sin(t * 2 + i) * 0.03));
    },
  };
}

function monster(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 1.4, -1.6), r: new THREE.Vector3(13, 13, 12.3) };
  const map = skinMap("#7c3aed", (x) => {
    for (let k = 0; k < 40; k++) {
      x.fillStyle = "rgba(196,181,253,0.55)";
      x.beginPath(); x.arc(rand(k + 900) * 1024, rand(k + 950) * 512, 8 + rand(k) * 18, 0, Math.PI * 2); x.fill();
    }
  });
  const fur = skin("#7c3aed", { map, sheen: "#ddd6fe", bump: 0.6, rough: 0.8 });
  root.add(headMesh(h, fur));
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(2.4, 24, 16), fur);
    ear.position.set(s * 12.2, 5, -2.5);
    ear.scale.set(0.7, 1.2, 0.7);
    root.add(ear);
  }
  // One big eye
  const eye = makeEye(4.3, "#facc15", "#a16207", fur, 1);
  place(eye.group, h, 0, 3.2, 4.3 * 0.4, 0.6);
  root.add(eye.group);
  const unibrow = brow(5, 0.6, skin("#3b0764", { bump: 0.5, rough: 0.9, sheen: "#a78bfa" }));
  place(unibrow, h, 0, 8.4, -0.3, 0.3);
  const ubBase = unibrow.position.clone();
  root.add(unibrow);
  const mouth = makeMouth(h, -4.6, 3.4, { tongue: "#22c55e", inside: "#3b0a2a" });
  root.add(mouth.group);
  const fangMat = new THREE.MeshPhysicalMaterial({ color: "#fffdf5", roughness: 0.25, clearcoat: 1 });
  const fangs = ([-1, 1] as const).map((s) => {
    const f = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.6, 16), fangMat);
    f.rotation.x = Math.PI;
    root.add(f);
    return { f, s };
  });
  addBlush(root, h, 7.5, -1.4, 2, "#f472b6");
  const sm = new Smoother();
  return {
    root,
    update: (raw) => {
      const e = sm.next(raw);
      eye.set(lid((e.blinkL + e.blinkR) / 2), e.lookX, e.lookY, e.squint);
      mouth.set(e);
      unibrow.position.copy(ubBase).add(new THREE.Vector3(0, e.browUp * 1.4 - e.browDown * 0.9, 0));
      unibrow.scale.set(1, 1 + e.browDown * 0.3, 1);
      const w = 3.4 * (1 + e.smile * 0.35 - e.pucker * 0.45);
      for (const { f, s } of fangs) {
        const x = s * w * 0.55, y = -4.6 + (e.smile - e.frown * 0.8) * 0.22 * 0.3 * w - 0.5;
        f.position.set(x, y, surfZ(h, x, y) + 0.3);
      }
    },
  };
}

function ghost(): Avatar {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const h: Ellipsoid = { c: new THREE.Vector3(0, 2.4, -1.4), r: new THREE.Vector3(12, 14.4, 12.2) };
  const mat = new THREE.MeshPhysicalMaterial({ color: "#f4f7ff", roughness: 0.35, sheen: 1, sheenColor: new THREE.Color("#c7d2fe"), emissive: "#9fb4ff", emissiveIntensity: 0.12, clearcoat: 0.4 });
  body.add(headMesh(h, mat, (p) => {
    // Wavy hem under the chin
    if (p.y < h.c.y - h.r.y * 0.75) p.y += Math.sin(Math.atan2(p.x, p.z) * 7) * 0.8;
  }));
  const black = new THREE.MeshPhysicalMaterial({ color: "#07070c", roughness: 0.08, clearcoat: 1 });
  const eyes = ([1, -1] as const).map((s) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), black);
    place(m, h, s * 3.8, 3.4, 0.25, 0.3);
    m.scale.set(1.9, 3.0, 0.6);
    m.userData.base = m.position.clone();
    body.add(m);
    return m;
  });
  const mouth = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), black);
  place(mouth, h, 0, -4.2, 0.2, 0.3);
  const mBase = mouth.position.clone();
  body.add(mouth);
  addBlush(body, h, 6.8, -0.8, 1.7, "#a5b4fc");
  const sm = new Smoother();
  return {
    root,
    update: (raw, t) => {
      const e = sm.next(raw);
      body.position.y = Math.sin(t * 1.7) * 0.45;
      body.rotation.z = Math.sin(t * 1.1) * 0.04;
      eyes.forEach((m, i) => {
        const b = lid(i ? e.blinkR : e.blinkL);
        m.scale.y = 3.0 * (1 - b * 0.92) * (1 + e.browUp * 0.15);
        m.position.copy(m.userData.base as THREE.Vector3).add(new THREE.Vector3(e.lookX * 0.6, e.lookY * 0.5 + e.browUp * 0.6, 0));
      });
      mouth.scale.set(1.1 + e.jaw * 0.5 - e.smile * 0.1 + e.pucker * 0.2, 0.45 + e.jaw * 2.8 + e.pucker * 0.6, 0.5);
      mouth.position.copy(mBase).add(new THREE.Vector3(0, -e.jaw * 1.4, 0));
      mat.emissiveIntensity = 0.12 + Math.sin(t * 2.3) * 0.05;
    },
  };
}

/** Flat shape bent onto the head surface (for carved pumpkin features). */
function conform(g: THREE.BufferGeometry, h: Ellipsoid, off: number) {
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setZ(i, surfZ(h, p.getX(i), p.getY(i)) + off);
  p.needsUpdate = true;
  g.computeVertexNormals();
}

function pumpkin(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 1.9, -1.7), r: new THREE.Vector3(13.8, 13.0, 12.9) };
  const ribs = canvasTex(1024, 512, (x) => {
    x.fillStyle = "#808080";
    x.fillRect(0, 0, 1024, 512);
    for (let k = 0; k < 20; k++) {
      const g = x.createLinearGradient(k * 51.2, 0, (k + 1) * 51.2, 0);
      g.addColorStop(0, "#202020"); g.addColorStop(0.5, "#d0d0d0"); g.addColorStop(1, "#202020");
      x.fillStyle = g;
      x.fillRect(k * 51.2, 0, 51.2, 512);
    }
  }, false);
  const map = skinMap("#f07d1a", (x) => {
    for (let k = 0; k < 20; k++) {
      x.fillStyle = "rgba(160,60,0,0.35)";
      x.fillRect(k * 51.2 - 4, 0, 8, 512);
    }
  });
  const mat = new THREE.MeshPhysicalMaterial({ map, bumpMap: ribs, bumpScale: 3, roughness: 0.45, clearcoat: 0.5, clearcoatRoughness: 0.3 });
  root.add(headMesh(h, mat, (p) => {
    const a = Math.atan2(p.x - h.c.x, p.z - h.c.z);
    const k = 1 + 0.045 * Math.cos(a * 10);
    p.x = h.c.x + (p.x - h.c.x) * k;
    p.z = h.c.z + (p.z - h.c.z) * k;
    const top = clamp01((p.y - h.c.y) / h.r.y);
    p.y -= top ** 6 * 2.2; // dimple at the stem
  }));
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.4, 4.2, 12), new THREE.MeshStandardMaterial({ color: "#5b4a23", roughness: 0.85 }));
  stem.position.set(0.4, h.c.y + h.r.y - 0.8, h.c.z);
  stem.rotation.z = -0.25;
  root.add(stem);
  const glow = new THREE.MeshStandardMaterial({ color: "#ffcf6b", emissive: "#ff9d2e", emissiveIntensity: 2.2, side: THREE.DoubleSide });
  const rim = new THREE.MeshStandardMaterial({ color: "#7a3305", roughness: 0.8, side: THREE.DoubleSide });
  const tri = (w: number, hh: number) => new THREE.Shape([new THREE.Vector2(-w / 2, -hh / 3), new THREE.Vector2(w / 2, -hh / 3), new THREE.Vector2(0, (2 * hh) / 3)]);
  const eyes = ([1, -1] as const).map((s) => {
    const pivot = new THREE.Group();
    pivot.position.set(s * 4.4, 3.2, 0);
    const g = new THREE.ShapeGeometry(tri(4.2, 3.8), 6);
    const m = new THREE.Mesh(g, glow);
    const r = new THREE.Mesh(new THREE.ShapeGeometry(tri(5.0, 4.6), 6), rim);
    pivot.add(r, m);
    root.add(pivot);
    return { pivot, m, r, s };
  });
  const nose = new THREE.Mesh(new THREE.ShapeGeometry(tri(2.2, 1.8), 4), glow);
  nose.position.set(0, -0.4, 0);
  nose.geometry.translate(0, -0.4, 0);
  conform(nose.geometry, h, 0.9);
  nose.position.set(0, 0, 0);
  root.add(nose);
  // Jagged grin, rebuilt as it opens
  const grin = (open: number, smile: number) => {
    const w = 9.5 * (1 + smile * 0.12), top = -3.6, hh = 1.6 + open * 4.5;
    const pts: THREE.Vector2[] = [];
    const n = 8;
    for (let k = 0; k <= n; k++) {
      const x = -w / 2 + (w * k) / n;
      const lift = (x / (w / 2)) ** 2 * (1.4 + smile * 1.2);
      pts.push(new THREE.Vector2(x, top + lift + (k % 2 ? -0.6 : 0)));
    }
    for (let k = n; k >= 0; k--) {
      const x = -w / 2 + (w * k) / n;
      const lift = (x / (w / 2)) ** 2 * (1.4 + smile * 1.2);
      const tooth = k > 1 && k < n - 1 && k % 3 === 0 ? 0.9 : 0;
      pts.push(new THREE.Vector2(x * 0.92, top + lift - hh * (1 - (x / (w / 2)) ** 2 * 0.6) + tooth));
    }
    return new THREE.Shape(pts);
  };
  const mouth = new THREE.Mesh(new THREE.ShapeGeometry(grin(0, 0), 4), glow);
  root.add(mouth);
  let lastKey = "";
  const sm = new Smoother();
  for (const e of eyes) {
    for (const m of [e.r, e.m]) {
      m.geometry.translate(e.pivot.position.x, e.pivot.position.y, 0);
      conform(m.geometry, h, m === e.m ? 0.95 : 0.85);
      m.geometry.translate(-e.pivot.position.x, -e.pivot.position.y, 0);
    }
  }
  return {
    root,
    update: (raw, t) => {
      const e = sm.next(raw);
      eyes.forEach(({ pivot, s }, i) => {
        const b = lid(i ? e.blinkR : e.blinkL);
        pivot.scale.y = Math.max(0.08, 1 - b * 0.92);
        pivot.rotation.z = s * e.browDown * 0.45 - s * e.browUp * 0.15;
      });
      const key = `${e.jaw.toFixed(2)}|${e.smile.toFixed(1)}`;
      if (key !== lastKey) {
        lastKey = key;
        mouth.geometry.dispose();
        mouth.geometry = new THREE.ShapeGeometry(grin(e.jaw, e.smile), 4);
        conform(mouth.geometry, h, 0.95);
      }
      // Candle flicker
      glow.emissiveIntensity = 2.0 + Math.sin(t * 13) * 0.25 + Math.sin(t * 7.3) * 0.2;
    },
  };
}

function robot(): Avatar {
  const root = new THREE.Group();
  const panel = canvasTex(1024, 1024, (x) => {
    x.fillStyle = "#808080";
    x.fillRect(0, 0, 1024, 1024);
    x.strokeStyle = "#303030";
    x.lineWidth = 6;
    x.strokeRect(60, 60, 904, 904);
    for (let k = 0; k < 4; k++) { x.fillStyle = "#c0c0c0"; x.beginPath(); x.arc(k < 2 ? 110 : 914, k % 2 ? 110 : 914, 18, 0, Math.PI * 2); x.fill(); }
  }, false);
  const metal = new THREE.MeshPhysicalMaterial({ color: "#a9bcd0", metalness: 0.9, roughness: 0.28, bumpMap: panel, bumpScale: 2, clearcoat: 0.6 });
  const head = new THREE.Mesh(new RoundedBoxGeometry(22, 27, 24, 6, 4.5), metal);
  head.position.set(0, 2.8, -2.6);
  root.add(head);
  const front = 1.5 + 0; // y centre
  const fz = -2.6 + 12; // front face z
  const screen = new THREE.Mesh(new RoundedBoxGeometry(18, 13.5, 1, 4, 0.5), new THREE.MeshPhysicalMaterial({ color: "#05070d", roughness: 0.05, metalness: 0.2, clearcoat: 1 }));
  screen.position.set(0, front + 0.6, fz + 0.2);
  root.add(screen);
  const cyan = new THREE.MeshBasicMaterial({ color: "#5eead4" });
  const pink = new THREE.MeshBasicMaterial({ color: "#f472b6", transparent: true, opacity: 0 });
  const sz = fz + 0.75;
  const eyes = ([1, -1] as const).map((s) => {
    const g = new THREE.Group();
    g.position.set(s * 4.2, front + 2.6, sz);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(2.1, 48), cyan);
    const ringM = new THREE.Mesh(new THREE.RingGeometry(2.4, 2.75, 48), cyan);
    g.add(disc, ringM);
    root.add(g);
    return { g, disc, s };
  });
  const brows = ([1, -1] as const).map((s) => {
    const b = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.5), cyan);
    b.position.set(s * 4.2, front + 5.6, sz);
    root.add(b);
    return { b, s };
  });
  const cheeks = ([1, -1] as const).map((s) => {
    const c = new THREE.Mesh(new THREE.CircleGeometry(1.1, 32), pink);
    c.position.set(s * 6.6, front - 0.6, sz);
    root.add(c);
    return c;
  });
  const bars = Array.from({ length: 9 }, (_, k) => {
    const b = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 1), cyan);
    b.position.set((k - 4) * 1.05, front - 3.4, sz);
    root.add(b);
    return b;
  });
  // Antenna and ear bolts
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.35, 5, 12), new THREE.MeshStandardMaterial({ color: "#64748b", metalness: 1, roughness: 0.3 }));
  rod.position.set(0, 2.8 + 13.5 + 2.3, -2.6);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(1.1, 24, 16), new THREE.MeshStandardMaterial({ color: "#f87171", emissive: "#ef4444", emissiveIntensity: 2 }));
  bulb.position.set(0, 2.8 + 13.5 + 5.2, -2.6);
  root.add(rod, bulb);
  for (const s of [-1, 1]) {
    const bolt = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, 1.6, 32), new THREE.MeshStandardMaterial({ color: "#64748b", metalness: 1, roughness: 0.3 }));
    bolt.rotation.z = Math.PI / 2;
    bolt.position.set(s * 11.6, 1.5, -2.6);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.8, 6), new THREE.MeshStandardMaterial({ color: "#f59e0b", metalness: 0.8, roughness: 0.3 }));
    cap.rotation.z = Math.PI / 2;
    cap.position.set(s * 12.6, 1.5, -2.6);
    root.add(bolt, cap);
  }
  const sm = new Smoother();
  return {
    root,
    update: (raw, t) => {
      const e = sm.next(raw);
      eyes.forEach(({ g, disc, s }, i) => {
        const b = lid(i ? e.blinkR : e.blinkL);
        g.scale.y = Math.max(0.08, 1 - b * 0.92 - e.squint * 0.3);
        disc.position.set(e.lookX * 0.7, e.lookY * 0.6, 0.02);
        g.rotation.z = s * e.browDown * 0.2;
      });
      brows.forEach(({ b, s }) => {
        b.position.y = front + 5.6 + e.browUp * 1.1 - e.browDown * 0.6;
        b.rotation.z = s * (e.browDown * 0.4 - e.browUp * 0.15);
      });
      for (const c of cheeks) (c.material as THREE.MeshBasicMaterial).opacity = Math.min(0.9, e.smile * 1.4);
      bars.forEach((b, k) => {
        const x = (k - 4) / 4;
        const talk = e.jaw > 0.15 ? 0.6 + 0.4 * Math.sin(t * 18 + k * 1.3) : 1;
        const hgt = 0.35 + e.jaw * 4.5 * (1 - x * x * 0.7) * talk;
        b.scale.y = hgt;
        b.position.y = front - 3.4 + (e.smile - e.frown) * x * x * 1.2;
      });
      (bulb.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.2 + Math.sin(t * 4) * 1.0;
    },
  };
}

export const AVATARS: Record<string, () => Avatar> = { kitty, panda, puppy, monster, ghost, pumpkin, robot };
