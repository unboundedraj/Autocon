// Animated character heads in the spirit of Memoji / Animoji: a stylised 3D head locked to
// your head pose that blinks, looks around, raises its brows, smiles and opens its mouth with you.
//
// Canonical face space (cm, +y up, +z toward the camera, +x = the subject's left):
// nose tip ≈ (0, -1.1, 7.5), forehead ≈ (0, 8.3, 4.5), chin ≈ (0, -9.4, 4.3), face sides ≈ (±7.7, 0.7, -2.4).
// Every head is a closed shape that encloses all of those, so the real face is never visible.
//
// Quality notes: features such as muzzles, cheeks, brows and noses are sculpted into one smooth
// head surface (soft displacement), markings and ambient occlusion are painted at exact surface
// positions, and eyes have a clear glossy cornea, lash line and lashes.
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
const rand = (n: number) => {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
};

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

/** Front surface z of the base ellipsoid at (x, y). */
function surfZ(h: Ellipsoid, x: number, y: number) {
  const u = (x - h.c.x) / h.r.x, v = (y - h.c.y) / h.r.y;
  return h.c.z + h.r.z * Math.sqrt(Math.max(0, 1 - u * u - v * v));
}
function surfNormal(h: Ellipsoid, x: number, y: number) {
  const z = surfZ(h, x, y);
  return new THREE.Vector3((x - h.c.x) / h.r.x ** 2, (y - h.c.y) / h.r.y ** 2, (z - h.c.z) / h.r.z ** 2).normalize();
}

/** A soft sculpted bump: pushes the surface out (or in, if negative) around a front-surface point. */
type Bump = { x: number; y: number; rx: number; ry: number; amt: number };

function bumpAt(bumps: Bump[], x: number, y: number) {
  let d = 0;
  for (const b of bumps) {
    const q = ((x - b.x) / b.rx) ** 2 + ((y - b.y) / b.ry) ** 2;
    d += b.amt * Math.exp(-q * 1.6);
  }
  return d;
}

/** Height of the sculpted front surface (base ellipsoid plus bumps), for placing details. */
const sculptZ = (h: Ellipsoid, bumps: Bump[], x: number, y: number) => surfZ(h, x, y) + bumpAt(bumps, x, y);

/** Place an object on the sculpted head surface, facing outward; `sink` pushes it in along the normal. */
function place(o: THREE.Object3D, h: Ellipsoid, bumps: Bump[], x: number, y: number, sink = 0, faceForward = 0) {
  const e = 0.25;
  const z = sculptZ(h, bumps, x, y);
  const dzdx = (sculptZ(h, bumps, x + e, y) - sculptZ(h, bumps, x - e, y)) / (2 * e);
  const dzdy = (sculptZ(h, bumps, x, y + e) - sculptZ(h, bumps, x, y - e)) / (2 * e);
  const n = (Number.isFinite(dzdx) && Number.isFinite(dzdy) ? new THREE.Vector3(-dzdx, -dzdy, 1).normalize() : surfNormal(h, x, y)).lerp(Z, faceForward).normalize();
  o.position.set(x, y, z).addScaledVector(n, -sink);
  o.quaternion.setFromUnitVectors(Z, n);
  return o;
}

/** Head mesh: ellipsoid, optional global deform, then the sculpted bumps on the front. */
function headMesh(h: Ellipsoid, mat: THREE.Material, bumps: Bump[] = [], deform?: (p: THREE.Vector3) => void, seg = 160) {
  const g = new THREE.SphereGeometry(1, seg, Math.round(seg * 0.75));
  const pos = g.getAttribute("position");
  const p = new THREE.Vector3();
  const dir = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.set(pos.getX(i), pos.getY(i), pos.getZ(i));
    dir.copy(p);
    p.multiply(h.r).add(h.c);
    // Bumps push straight toward the camera, so sculptZ() matches the mesh exactly on the front.
    if (dir.z > -0.2) p.z += bumpAt(bumps, p.x, p.y) * smoothstep(-0.2, 0.3, dir.z);
    deform?.(p);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}

// ------------------------------------------------------------------ painting in head UV space

const TW = 2048, TH = 1024;

/** Canvas pixel of a front-surface point (matches SphereGeometry's UVs before deformation). */
function uvPx(h: Ellipsoid, x: number, y: number): [number, number] {
  const dx = (x - h.c.x) / h.r.x, dy = (y - h.c.y) / h.r.y;
  const dz = (surfZ(h, x, y) - h.c.z) / h.r.z;
  const theta = Math.acos(Math.max(-1, Math.min(1, dy)));
  let phi = Math.atan2(dz, -dx);
  if (phi < 0) phi += Math.PI * 2;
  return [(phi / (Math.PI * 2)) * TW, (theta / Math.PI) * TH];
}
/** Pixels per cm at a point (horizontal, vertical) for sizing painted shapes. */
const pxPerCm = (h: Ellipsoid): [number, number] => [TW / (2 * Math.PI * h.r.x), TH / (Math.PI * h.r.y)];

type Painter = {
  x: CanvasRenderingContext2D;
  /** Soft-edged ellipse at a front-surface point (cm sizes). */
  blob: (cx: number, cy: number, rx: number, ry: number, color: string, soft?: number, rot?: number) => void;
};

function headTexture(h: Ellipsoid, base: string, paint?: (p: Painter) => void, speckle = 0.05) {
  const c = document.createElement("canvas");
  c.width = TW;
  c.height = TH;
  const x = c.getContext("2d")!;
  x.fillStyle = base;
  x.fillRect(0, 0, TW, TH);
  for (let k = 0; k < 30000; k++) {
    x.fillStyle = rand(k + 50) < 0.5 ? `rgba(255,255,255,${speckle})` : `rgba(0,0,0,${speckle})`;
    x.fillRect(rand(k + 51) * TW, rand(k + 52) * TH, 2, 2);
  }
  const [kx, ky] = pxPerCm(h);
  const blob: Painter["blob"] = (cx, cy, rx, ry, color, soft = 0.5, rot = 0) => {
    const [px, py] = uvPx(h, cx, cy);
    x.save();
    x.translate(px, py);
    x.rotate(rot);
    x.scale(rx * kx, ry * ky);
    const g = x.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, color);
    g.addColorStop(Math.max(0, 1 - soft), color);
    g.addColorStop(1, color.replace(/[\d.]+\)$/, "0)").replace(/^#([0-9a-f]{6})$/i, "rgba(0,0,0,0)"));
    x.fillStyle = g;
    x.beginPath(); x.arc(0, 0, 1, 0, Math.PI * 2); x.fill();
    x.restore();
  };
  paint?.({ x, blob });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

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

/** Fine fur or skin grain for a bump map. Fur strokes run downward like real pelts. */
const grain = (kind: "fur" | "skin" | "hair" = "fur") =>
  canvasTex(1024, 512, (x) => {
    x.fillStyle = "#808080";
    x.fillRect(0, 0, 1024, 512);
    const n = kind === "skin" ? 9000 : 30000;
    for (let k = 0; k < n; k++) {
      const v = rand(k) < 0.5 ? 255 : 0;
      x.fillStyle = `rgba(${v},${v},${v},${kind === "skin" ? 0.05 : 0.1})`;
      const px = rand(k + 1) * 1024, py = rand(k + 2) * 512;
      if (kind === "hair") x.fillRect(px, py, 1, 10 + rand(k + 3) * 30);
      else if (kind === "fur") x.fillRect(px, py, 1.5, 3 + rand(k + 3) * 5);
      else x.fillRect(px, py, 2, 2);
    }
  }, false);

type SkinOpts = { map?: THREE.Texture; sheen?: string; rough?: number; bump?: number; grain?: "fur" | "skin" | "hair"; glow?: string; clearcoat?: number };

/** Soft, slightly translucent-looking material: sheen for fuzz, a faint warm glow for subsurface light. */
function skin(color: string, o: SkinOpts = {}) {
  return new THREE.MeshPhysicalMaterial({
    color: o.map ? "#ffffff" : color,
    map: o.map ?? null,
    roughness: o.rough ?? 0.6,
    sheen: o.sheen ? 1 : 0,
    sheenRoughness: 0.4,
    sheenColor: new THREE.Color(o.sheen ?? "#ffffff"),
    bumpMap: o.bump ? grain(o.grain) : null,
    bumpScale: o.bump ?? 0,
    clearcoat: o.clearcoat ?? 0.12,
    clearcoatRoughness: 0.5,
    emissive: new THREE.Color(o.glow ?? "#000000"),
    emissiveIntensity: o.glow ? 0.08 : 0,
  });
}

// ------------------------------------------------------------------ eyes

/** Eyeball texture on the sphere's UVs: sclera with an iris and pupil at the front (u = 0.25). */
function eyeTex(iris: string, irisDark: string, catPupil: boolean) {
  return canvasTex(1024, 512, (x) => {
    const sg = x.createLinearGradient(0, 0, 1024, 0);
    sg.addColorStop(0, "#d6dae0"); sg.addColorStop(0.25, "#fbfbfd"); sg.addColorStop(0.5, "#d6dae0"); sg.addColorStop(1, "#c8ccd2");
    x.fillStyle = sg;
    x.fillRect(0, 0, 1024, 512);
    const cx = 256, cy = 256, R = 100;
    const g = x.createRadialGradient(cx, cy, 8, cx, cy, R);
    g.addColorStop(0, irisDark); g.addColorStop(0.35, iris); g.addColorStop(0.8, iris); g.addColorStop(0.92, irisDark); g.addColorStop(1, "#0a0a10");
    x.fillStyle = g;
    x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.fill();
    // Iris fibres and flecks
    for (let k = 0; k < 140; k++) {
      const a = (k / 140) * Math.PI * 2 + rand(k) * 0.04;
      x.strokeStyle = rand(k + 9) < 0.5 ? "rgba(255,255,255,0.22)" : "rgba(0,0,0,0.18)";
      x.lineWidth = 1.5;
      x.beginPath(); x.moveTo(cx + Math.cos(a) * 40, cy + Math.sin(a) * 40); x.lineTo(cx + Math.cos(a) * (R - 10), cy + Math.sin(a) * (R - 10)); x.stroke();
    }
    x.fillStyle = "#040406";
    x.beginPath();
    if (catPupil) x.ellipse(cx, cy, 14, 58, 0, 0, Math.PI * 2);
    else x.arc(cx, cy, 42, 0, Math.PI * 2);
    x.fill();
  });
}

type EyeOpts = { iris: string; irisDark: string; lidMat: THREE.Material; lashes?: number; lashColor?: string; catPupil?: boolean };
type Eye = { group: THREE.Group; set: (blink: number, lookX: number, lookY: number, squint: number) => void };

/** A glossy eye: iris follows your gaze, skin lids blink, with a clear cornea, lash line and lashes. */
function makeEye(r: number, side: 1 | -1, o: EyeOpts): Eye {
  const group = new THREE.Group();
  const ballPivot = new THREE.Group();
  const ball = new THREE.Mesh(
    new THREE.SphereGeometry(r, 48, 32),
    new THREE.MeshPhysicalMaterial({ map: eyeTex(o.iris, o.irisDark, !!o.catPupil), roughness: 0.25, clearcoat: 0.3 }),
  );
  // Clear cornea: a glossy shell that catches the room's reflections like a real eye.
  const cornea = new THREE.Mesh(
    new THREE.SphereGeometry(r * 1.015, 48, 32),
    new THREE.MeshPhysicalMaterial({ color: "#ffffff", transparent: true, opacity: 0.08, roughness: 0, clearcoat: 1, clearcoatRoughness: 0, envMapIntensity: 3, depthWrite: false }),
  );
  ballPivot.add(ball, cornea);
  const glint = new THREE.Mesh(new THREE.SphereGeometry(r * 0.13, 16, 12), new THREE.MeshBasicMaterial({ color: "#ffffff" }));
  glint.position.set(-side * r * 0.25 + r * 0.12, r * 0.38, r * 0.93);
  glint.scale.set(1.2, 1, 0.3);
  const glint2 = glint.clone();
  glint2.scale.multiplyScalar(0.45);
  glint2.position.set(side * r * 0.2 - r * 0.15, -r * 0.18, r * 0.98);

  const upper = new THREE.Mesh(new THREE.SphereGeometry(r * 1.07, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), o.lidMat);
  const lower = new THREE.Mesh(new THREE.SphereGeometry(r * 1.055, 48, 24, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), o.lidMat);
  // Lash line along the front edge of the upper lid, and lashes curling up and out.
  const lashMat = new THREE.MeshStandardMaterial({ color: o.lashColor ?? "#1a1412", roughness: 0.6 });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(r * 1.07, r * 0.055, 8, 48, Math.PI), lashMat);
  rim.rotation.x = Math.PI / 2;
  upper.add(rim);
  const nl = o.lashes ?? 0;
  for (let k = 0; k < nl; k++) {
    const a = Math.PI * (0.25 + (0.5 * k) / Math.max(1, nl - 1)) + (side > 0 ? 0.12 : -0.12);
    const lash = new THREE.Mesh(new THREE.ConeGeometry(r * 0.045, r * (0.4 + 0.15 * Math.sin((k / Math.max(1, nl - 1)) * Math.PI)), 6), lashMat);
    const px = Math.cos(a) * r * 1.07, pz = Math.sin(a) * r * 1.07;
    lash.position.set(px, r * 0.12, pz);
    lash.lookAt(px * 3, r * 1.4, pz * 3);
    lash.rotateX(Math.PI / 2);
    upper.add(lash);
  }
  group.add(ballPivot, glint, glint2, upper, lower);
  return {
    group,
    set: (blink, lookX, lookY, squint) => {
      ballPivot.rotation.set(-lookY * 0.35, lookX * 0.45, 0);
      // Wide open by default (big, friendly eyes); smiles only narrow them slightly.
      upper.rotation.x = lerp(-1.0, 1.62, Math.max(blink, smoothstep(0.45, 1, squint) * 0.3));
      lower.rotation.x = lerp(0.95, 0.35, Math.max(smoothstep(0.4, 1, squint) * 0.6, blink * 0.4));
      glint.visible = glint2.visible = blink < 0.6;
    },
  };
}

// ------------------------------------------------------------------ mouth, brows, blush

type MouthOpts = { tongue?: string; teeth?: boolean; inside?: string; lip?: string; lipW?: number };

/** Animated mouth: a curved opening on the head surface with teeth and a tongue inside, optional lips. */
function makeMouth(h: Ellipsoid, bumps: Bump[], y0: number, w: number, o: MouthOpts = {}) {
  const tex = canvasTex(512, 512, (x) => {
    const g = x.createRadialGradient(256, 256, 20, 256, 256, 300);
    g.addColorStop(0, "#14050a"); g.addColorStop(1, o.inside ?? "#5a1622");
    x.fillStyle = g;
    x.fillRect(0, 0, 512, 512);
    if (o.teeth !== false) {
      const tg = x.createLinearGradient(0, 0, 0, 96);
      tg.addColorStop(0, "#ffffff"); tg.addColorStop(1, "#e6dfd0");
      x.fillStyle = tg;
      x.beginPath(); x.roundRect(80, -20, 352, 112, 34); x.fill();
      x.strokeStyle = "rgba(150,140,120,0.45)"; x.lineWidth = 3;
      for (let k = 1; k < 6; k++) { x.beginPath(); x.moveTo(80 + (352 * k) / 6, 0); x.lineTo(80 + (352 * k) / 6, 84); x.stroke(); }
    }
    const tg = x.createRadialGradient(256, 470, 10, 256, 470, 230);
    tg.addColorStop(0, o.tongue ?? "#f0788a"); tg.addColorStop(0.75, o.tongue ?? "#d94f66"); tg.addColorStop(1, "#5a1622");
    x.fillStyle = tg;
    x.beginPath(); x.ellipse(256, 512, 200, 210, 0, Math.PI, 0); x.fill();
    x.strokeStyle = "rgba(90,15,30,0.5)"; x.lineWidth = 6;
    x.beginPath(); x.moveTo(256, 330); x.lineTo(256, 512); x.stroke();
    blot(x, 200, 400, 40, "rgba(255,255,255,0.25)");
  });
  const geo = new THREE.CircleGeometry(1, 64);
  const base = (geo.getAttribute("position").array as Float32Array).slice();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, side: THREE.DoubleSide }));
  let lip: THREE.Mesh | null = null;
  let lipBase: Float32Array | null = null;
  if (o.lip) {
    const lg = new THREE.RingGeometry(1, 1 + (o.lipW ?? 0.32), 64, 2);
    lipBase = (lg.getAttribute("position").array as Float32Array).slice();
    lip = new THREE.Mesh(lg, new THREE.MeshPhysicalMaterial({ color: o.lip, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.2, sheen: 0.5, sheenColor: new THREE.Color("#ffd1dc"), side: THREE.DoubleSide }));
  }
  const group = new THREE.Group();
  group.add(mesh);
  if (lip) group.add(lip);
  const shape = (src: Float32Array, pos: THREE.BufferAttribute, sx: number, hh: number, curve: number, off: number, puff: number) => {
    const arr = pos.array as Float32Array;
    for (let i = 0; i < pos.count; i++) {
      const bx = src[i * 3], by = src[i * 3 + 1];
      const x = bx * sx;
      // Opens mostly downward; corners lift with a smile.
      const y = y0 + (by > 0 ? by * hh * 0.35 : by * hh) + curve * (x / sx) ** 2 * sx;
      const rr = Math.hypot(bx, by);
      arr[i * 3] = x;
      arr[i * 3 + 1] = y;
      arr[i * 3 + 2] = sculptZ(h, bumps, x, y) + off + (rr > 1 ? Math.sin(Math.min(1, (rr - 1) / 0.32) * Math.PI) * puff : 0);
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
      shape(base, pos, sx, hh, curve, 0.1, 0);
      if (lip && lipBase) {
        const lp = lip.geometry.getAttribute("position") as THREE.BufferAttribute;
        shape(lipBase, lp, sx, hh, curve, 0.18, 0.35 + e.pucker * 0.4);
        lip.geometry.computeVertexNormals();
      }
    },
  };
}

function blot(x: CanvasRenderingContext2D, px: number, py: number, r: number, rgbaStr: string) {
  const g = x.createRadialGradient(px, py, 0, px, py, r);
  g.addColorStop(0, rgbaStr);
  g.addColorStop(1, rgbaStr.replace(/[\d.]+\)$/, "0)"));
  x.fillStyle = g;
  x.beginPath(); x.arc(px, py, r, 0, Math.PI * 2); x.fill();
}

function brow(len: number, thick: number, mat: THREE.Material) {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(thick, len, 6, 16), mat);
  m.rotation.z = Math.PI / 2;
  m.scale.set(1, 1, 0.5);
  const pivot = new THREE.Group();
  pivot.add(m);
  return pivot;
}

/** Shared face rig: two eyes, optional brows, mouth, smoothing. */
function faceRig(root: THREE.Group, h: Ellipsoid, bumps: Bump[], o: {
  eyeX: number; eyeY: number; eyeR: number; eye: EyeOpts;
  mouthY: number; mouthW: number; mouth?: MouthOpts;
  brows?: { mat: THREE.Material; len: number; thick: number; y: number; tilt?: number };
}) {
  const eyes = ([1, -1] as const).map((s) => {
    const e = makeEye(o.eyeR, s, o.eye);
    place(e.group, h, bumps, s * o.eyeX, o.eyeY, o.eyeR * 0.45, 0.55);
    root.add(e.group);
    return e;
  });
  const mouth = makeMouth(h, bumps, o.mouthY, o.mouthW, o.mouth);
  root.add(mouth.group);
  const brows = o.brows
    ? ([1, -1] as const).map((s) => {
        const b = brow(o.brows!.len, o.brows!.thick, o.brows!.mat);
        place(b, h, bumps, s * o.eyeX, o.brows!.y, -0.15, 0.3);
        b.userData.base = b.position.clone();
        b.userData.side = s;
        b.userData.rest = (o.brows!.tilt ?? 0) * s;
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
      b.rotation.z = (b.userData.rest as number) + (b.userData.side as number) * (e.browDown * 0.35 - e.browUp * 0.15);
    }
    return e;
  };
}

/** Painted ambient occlusion around the eye sockets and under the nose, so features sit in the face. */
function paintAO(p: Painter, eyeX: number, eyeY: number, eyeR: number, tint = "rgba(60,30,20,0.28)") {
  for (const s of [-1, 1]) p.blob(s * eyeX, eyeY, eyeR * 1.7, eyeR * 1.45, tint, 0.9);
}

// ------------------------------------------------------------------ creatures

function monster(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 1.4, -1.6), r: new THREE.Vector3(13, 13, 12.3) };
  const bumps: Bump[] = [
    { x: 0, y: 8.2, rx: 4.6, ry: 1.4, amt: 0.9 }, // heavy brow
    { x: -8, y: -3.5, rx: 3.6, ry: 3.2, amt: 0.8 }, { x: 8, y: -3.5, rx: 3.6, ry: 3.2, amt: 0.8 },
  ];
  const map = headTexture(h, "#7c3aed", (p) => {
    for (let k = 0; k < 18; k++) p.blob((rand(k + 900) - 0.5) * 22, (rand(k + 950) - 0.5) * 20, 0.6 + rand(k) * 1.1, 0.6 + rand(k) * 1.1, "rgba(196,181,253,0.7)", 0.3);
    p.blob(0, 3.2, 6, 5.4, "rgba(40,10,80,0.35)", 0.9); // socket shadow
  });
  const fur = skin("#7c3aed", { map, sheen: "#ddd6fe", bump: 0.6, rough: 0.8, glow: "#a855f7" });
  root.add(headMesh(h, fur, bumps));
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(2.4, 24, 16), fur);
    ear.position.set(s * 12.2, 5, -2.5);
    ear.scale.set(0.7, 1.2, 0.7);
    root.add(ear);
  }
  const eye = makeEye(4.3, 1, { iris: "#facc15", irisDark: "#a16207", lidMat: fur, lashes: 7, lashColor: "#2e1065", catPupil: true });
  place(eye.group, h, bumps, 0, 3.2, 4.3 * 0.42, 0.6);
  root.add(eye.group);
  const unibrow = brow(5, 0.6, skin("#3b0764", { bump: 0.5, rough: 0.9, sheen: "#a78bfa" }));
  place(unibrow, h, bumps, 0, 8.9, -0.2, 0.3);
  const ubBase = unibrow.position.clone();
  root.add(unibrow);
  const mouth = makeMouth(h, bumps, -4.6, 3.4, { tongue: "#22c55e", inside: "#3b0a2a" });
  root.add(mouth.group);
  const fangMat = new THREE.MeshPhysicalMaterial({ color: "#fffdf5", roughness: 0.25, clearcoat: 1 });
  const fangs = ([-1, 1] as const).map((s) => {
    const f = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.6, 16), fangMat);
    f.rotation.x = Math.PI;
    root.add(f);
    return { f, s };
  });
  addBlush(root, h, bumps, 7.5, -1.4, 2, "#f472b6");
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
        f.position.set(x, y, sculptZ(h, bumps, x, y) + 0.3);
      }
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
  const map = canvasTex(1024, 512, (x) => {
    x.fillStyle = "#f07d1a";
    x.fillRect(0, 0, 1024, 512);
    for (let k = 0; k < 20; k++) { x.fillStyle = "rgba(160,60,0,0.35)"; x.fillRect(k * 51.2 - 4, 0, 8, 512); }
    for (let k = 0; k < 4000; k++) { x.fillStyle = rand(k) < 0.5 ? "rgba(255,200,120,0.06)" : "rgba(90,30,0,0.06)"; x.fillRect(rand(k + 1) * 1024, rand(k + 2) * 512, 3, 3); }
  });
  const mat = new THREE.MeshPhysicalMaterial({ map, bumpMap: ribs, bumpScale: 3, roughness: 0.45, clearcoat: 0.5, clearcoatRoughness: 0.3 });
  root.add(headMesh(h, mat, [], (p) => {
    const a = Math.atan2(p.x - h.c.x, p.z - h.c.z);
    const k = 1 + 0.045 * Math.cos(a * 10);
    p.x = h.c.x + (p.x - h.c.x) * k;
    p.z = h.c.z + (p.z - h.c.z) * k;
    const top = clamp01((p.y - h.c.y) / h.r.y);
    p.y -= top ** 6 * 2.2; // dimple at the stem
  }, 128));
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
    const m = new THREE.Mesh(new THREE.ShapeGeometry(tri(4.2, 3.8), 6), glow);
    const r = new THREE.Mesh(new THREE.ShapeGeometry(tri(5.0, 4.6), 6), rim);
    pivot.add(r, m);
    root.add(pivot);
    return { pivot, m, r, s };
  });
  const nose = new THREE.Mesh(new THREE.ShapeGeometry(tri(2.2, 1.8), 4), glow);
  nose.geometry.translate(0, -0.4, 0);
  conform(nose.geometry, h, 0.9);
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
      glow.emissiveIntensity = 2.0 + Math.sin(t * 13) * 0.25 + Math.sin(t * 7.3) * 0.2; // candle flicker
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
  const front = 1.5;
  const fz = -2.6 + 12;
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
    g.add(disc, new THREE.Mesh(new THREE.RingGeometry(2.4, 2.75, 48), cyan));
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
        b.scale.y = 0.35 + e.jaw * 4.5 * (1 - x * x * 0.7) * talk;
        b.position.y = front - 3.4 + (e.smile - e.frown) * x * x * 1.2;
      });
      (bulb.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.2 + Math.sin(t * 4) * 1.0;
    },
  };
}

function addBlush(root: THREE.Object3D, h: Ellipsoid, bumps: Bump[], x: number, y: number, size: number, color = "#ff6b8a") {
  const tex = canvasTex(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 4, 64, 64, 62);
    g.addColorStop(0, color); g.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.5, depthWrite: false });
  for (const s of [-1, 1]) {
    const m = new THREE.Mesh(new THREE.CircleGeometry(size, 32), mat);
    place(m, h, bumps, s * x, y, -0.08);
    m.scale.y = 0.7;
    root.add(m);
  }
}

// ------------------------------------------------------------------ original cartoon characters

/** Flat badge shapes, extruded into small 3D emblems. */
function starShape(r: number, inner = 0.45, points = 5) {
  const s = new THREE.Shape();
  for (let k = 0; k < points * 2; k++) {
    const a = Math.PI / 2 + (k * Math.PI) / points, rr = k % 2 ? r * inner : r;
    if (k) s.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    else s.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  s.closePath();
  return s;
}
function crescentShape(r: number) {
  const s = new THREE.Shape();
  s.absarc(0, 0, r, Math.PI * 0.25, Math.PI * 1.75, false);
  s.absarc(r * 0.42, 0, r * 0.78, Math.PI * 1.62, Math.PI * 0.38, true);
  return s;
}
function gearShape(r: number, teeth = 10) {
  const s = new THREE.Shape();
  for (let k = 0; k < teeth * 4; k++) {
    const a = (k / (teeth * 4)) * Math.PI * 2;
    const rr = k % 4 < 2 ? r : r * 0.78;
    if (k) s.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    else s.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  s.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, r * 0.35, 0, Math.PI * 2, true);
  s.holes.push(hole);
  return s;
}
const emblem = (shape: THREE.Shape, depth: number, mat: THREE.Material) =>
  new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: depth * 0.4, bevelSize: depth * 0.4, bevelSegments: 3 }), mat);
const shiny = (color: string, metal = 0) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.3, metalness: metal, clearcoat: 1, clearcoatRoughness: 0.15 });

/** A band (headband, bandana) hugging the head at height y. */
function headBand(root: THREE.Group, h: Ellipsoid, y: number, height: number, mat: THREE.Material, grow = 0.5) {
  const k = Math.sqrt(Math.max(0.05, 1 - ((y - h.c.y) / h.r.y) ** 2));
  const band = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.04, 1, 72, 1, true), mat);
  band.position.set(h.c.x, y, h.c.z);
  band.scale.set(h.r.x * k + grow, height, h.r.z * k + grow);
  root.add(band);
  return h.c.z + h.r.z * k + grow; // front z of the band
}

/** Cloth tails trailing from the back of a band. */
function bandTails(root: THREE.Group, h: Ellipsoid, y: number, mat: THREE.Material, side = 0) {
  for (const s of [-1, 1]) {
    const tail = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), mat);
    tail.scale.set(1.2, 4.2, 0.35);
    tail.position.set(side * h.r.x * 0.7 + s * 1.2, y - 3.5, h.c.z - h.r.z * (side ? 0.4 : 0.95));
    tail.rotation.z = s * 0.35;
    root.add(tail);
  }
}

type HairStyle = "spiky" | "sidetail" | "bandana";

type Character = {
  skin: string; skinShade: string; hair: string; hairSheen: string;
  iris: string; irisDark: string; lip: string; lashes: number;
  hairstyle: HairStyle;
  /** Bigger, anime-style eyes. */
  eyeR?: number;
  freckles?: boolean;
  paint?: (p: Painter) => void;
  /** Hats, bands, patches and badges, placed on the finished head. */
  extras?: (root: THREE.Group, h: Ellipsoid, bumps: Bump[]) => void;
};

/** Sculpted hair from smooth clumps; always covers the scalp. */
function buildHair(root: THREE.Group, h: Ellipsoid, st: Character) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: st.hair, roughness: 0.38, sheen: 1, sheenRoughness: 0.3, sheenColor: new THREE.Color(st.hairSheen),
    bumpMap: grain("hair"), bumpScale: 0.7, clearcoat: 0.5, clearcoatRoughness: 0.3,
  });
  const lump = (x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0, rz = 0) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.rotation.set(rx, 0, rz);
    root.add(m);
    return m;
  };
  if (st.hairstyle !== "bandana") {
    // Scalp cap; its front edge forms the hairline above the brows.
    const cap = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64, 0, Math.PI * 2, 0, Math.PI * 0.45), mat);
    cap.position.copy(h.c).add(new THREE.Vector3(0, 0.6, -0.6));
    cap.scale.set(h.r.x + 0.9, h.r.y + 1.2, h.r.z + 0.6);
    cap.rotation.x = -0.3;
    root.add(cap);
  }
  lump(0, h.c.y + 2, h.c.z - 3.5, h.r.x - 0.2, h.r.y * 0.95, h.r.z * 0.85); // back of the head
  const spike = (dir: THREE.Vector3, len: number, r: number, at: THREE.Vector3) => {
    const m = new THREE.Mesh(new THREE.ConeGeometry(r, len, 20), mat);
    m.position.copy(at).addScaledVector(dir, len * 0.4);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    root.add(m);
  };
  if (st.hairstyle === "spiky") {
    // Spikes radiating from the crown and back, plus bangs falling over the forehead.
    for (let k = 0; k < 15; k++) {
      const a = -Math.PI * 0.15 + (k / 14) * Math.PI * 1.3; // over the top, from side to side
      const tilt = -0.55 - rand(k + 10) * 0.5; // lean back
      const dir = new THREE.Vector3(Math.cos(a), Math.sin(a) * Math.cos(tilt) + 0.2, Math.sin(tilt) * 0.9).normalize();
      const at = new THREE.Vector3(h.c.x + dir.x * h.r.x * 0.95, h.c.y + 2 + dir.y * h.r.y * 0.92, h.c.z + dir.z * h.r.z * 0.8);
      spike(dir, 9 + rand(k + 20) * 4, 2.8, at);
    }
    // Bangs spiking down over the forehead
    for (const [x, rz] of [[-4.6, 0.55], [-1.6, 0.2], [1.6, -0.2], [4.6, -0.55]] as const) {
      const dir = new THREE.Vector3(Math.sin(rz), -1, 0.35).normalize();
      spike(dir, 5.5, 1.9, new THREE.Vector3(x, 11.6, 7.4));
    }
  } else if (st.hairstyle === "sidetail") {
    lump(0, h.c.y + h.r.y - 2.4, 5.4, 7.8, 2.6, 3.0, -0.6, 0); // bangs
    for (let k = 0; k < 5; k++) lump(h.r.x + 1.2 + k * 0.5, h.c.y + 5 - k * 3.2, h.c.z - 1.5, 2.6 - k * 0.25, 2.4, 2.6 - k * 0.25); // ponytail
    const clip = emblem(starShape(2.0), 0.6, shiny("#facc15", 0.6));
    clip.position.set(h.r.x - 0.6, h.c.y + 6.2, h.c.z + 2.2);
    clip.rotation.y = 0.9;
    root.add(clip);
  } else {
    // Bandana over the crown, hair tufts sticking out at the sides and back.
    for (let k = 0; k < 9; k++) {
      const a = Math.PI * (0.05 + (k / 8) * 0.9);
      const dir = new THREE.Vector3(-Math.cos(a), -0.35, -Math.sin(a) * 0.6).normalize();
      spike(dir, 3.6, 1.4, new THREE.Vector3(-Math.cos(a) * (h.r.x - 0.5), h.c.y + 3.5, h.c.z - Math.sin(a) * (h.r.z - 2)));
    }
    lump(-3.5, h.c.y + h.r.y - 4.2, 6.2, 2.2, 1.2, 1.4, -0.4, 0.5); // fringe peeking out
    lump(2.8, h.c.y + h.r.y - 4.4, 6.0, 2.0, 1.1, 1.3, -0.4, -0.4);
  }
  return mat;
}

/** A Memoji-style cartoon person with the shared animated face rig. */
function character(st: Character): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 1.6, -1.6), r: new THREE.Vector3(11.6, 13.2, 12.1) };
  const er = st.eyeR ?? 2.2;
  const bumps: Bump[] = [
    { x: 0, y: -0.9, rx: 1.2, ry: 2.0, amt: 0.9 }, // small cartoon nose
    { x: 0, y: -2.0, rx: 1.1, ry: 0.8, amt: 0.4 },
    { x: -4.8, y: -2.8, rx: 2.8, ry: 2.4, amt: 0.6 }, { x: 4.8, y: -2.8, rx: 2.8, ry: 2.4, amt: 0.6 }, // cheeks
    { x: 0, y: -8.2, rx: 2.4, ry: 1.5, amt: 0.5 }, // chin
    { x: -4.2, y: 2.8, rx: er * 1.1, ry: er * 0.85, amt: -0.4 }, { x: 4.2, y: 2.8, rx: er * 1.1, ry: er * 0.85, amt: -0.4 }, // sockets
  ];
  const map = headTexture(h, st.skin, (p) => {
    paintAO(p, 4.2, 2.8, er, rgba(st.skinShade, 0.32));
    for (const s of [-1, 1]) p.blob(s * 4.8, -3.0, 2.4, 1.6, "rgba(255,110,130,0.3)", 0.9); // rosy cheeks
    p.blob(0, -3.2, 1.3, 0.6, rgba(st.skinShade, 0.3), 0.9);
    p.blob(0, -7.0, 2.0, 0.8, rgba(st.skinShade, 0.22), 0.9);
    st.paint?.(p);
    if (st.freckles) for (let k = 0; k < 36; k++) {
      const s = k % 2 ? 1 : -1;
      p.blob(s * (2.4 + rand(k) * 3.8), -0.8 - rand(k + 7) * 2.6, 0.15, 0.15, "rgba(170,90,45,0.6)", 0.4);
    }
  }, 0.02);
  const skinMat = skin(st.skin, { map, sheen: "#ffe4d6", rough: 0.5, bump: 0.12, grain: "skin", glow: "#ff6a4a" });
  root.add(headMesh(h, skinMat, bumps, (p) => {
    if (p.y < h.c.y) p.x *= 1 - 0.14 * clamp01((h.c.y - p.y) / h.r.y); // soft cartoon jaw
  }));
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), skinMat);
    ear.position.set(s * 11.2, 0.6, -2.4);
    ear.scale.set(1.0, 2.5, 1.9);
    ear.rotation.y = s * 0.3;
    root.add(ear);
  }
  const hairMat = buildHair(root, h, st);
  st.extras?.(root, h, bumps);
  const rig = faceRig(root, h, bumps, {
    eyeX: 4.2, eyeY: 2.8, eyeR: er,
    eye: { iris: st.iris, irisDark: st.irisDark, lidMat: skinMat, lashes: st.lashes, lashColor: "#17120f" },
    mouthY: -5.3, mouthW: 2.0, mouth: { lip: st.lip, lipW: 0.3, tongue: "#e8697e" },
    brows: { mat: hairMat, len: 2.5, thick: 0.4, y: 6.3, tilt: 0.12 },
  });
  return { root, update: (e) => void rig(e) };
}

/** Kaze: a young ninja with spiky teal hair and a headband with a crescent-moon plate. */
const kaze = () => character({
  skin: "#f1c7a4", skinShade: "#b0705a", hair: "#14b8a6", hairSheen: "#99f6e4", iris: "#2563eb", irisDark: "#1e3a8a",
  lip: "#c9756e", lashes: 2, hairstyle: "spiky", eyeR: 2.5,
  extras: (root, h) => {
    const cloth = skin("#3730a3", { sheen: "#a5b4fc", rough: 0.8 });
    const fz = headBand(root, h, 8.4, 2.4, cloth, 0.7);
    const plate = new THREE.Mesh(new RoundedBoxGeometry(6.4, 2.6, 0.6, 3, 0.3), shiny("#cbd5e1", 0.9));
    plate.position.set(0, 8.4, fz + 0.1);
    const moon = emblem(crescentShape(0.95), 0.18, shiny("#475569", 0.9));
    moon.position.set(-0.2, 8.4, fz + 0.45);
    root.add(plate, moon);
    bandTails(root, h, 8.4, cloth);
  },
});

/** Stella: a magical-girl hero with a lavender side ponytail, star clip and sparkly eyes. */
const stella = () => character({
  skin: "#f8d5c0", skinShade: "#c08070", hair: "#b794f4", hairSheen: "#f5d0fe", iris: "#ec4899", irisDark: "#831843",
  lip: "#e26a8c", lashes: 8, hairstyle: "sidetail", eyeR: 2.75,
  paint: (p) => {
    // Tiny painted sparkles under each eye
    for (const s of [-1, 1]) for (const [dx, dy, r] of [[1.6, -1.4, 0.35], [2.6, -0.6, 0.22]] as const) {
      p.blob(s * (4.2 + dx), 2.8 + dy, r, r * 0.25, "rgba(255,255,255,0.95)", 0.2);
      p.blob(s * (4.2 + dx), 2.8 + dy, r * 0.25, r, "rgba(255,255,255,0.95)", 0.2);
    }
  },
  extras: (root, h) => {
    // A small tiara band with a gem
    const gold = shiny("#f5c542", 0.8);
    const fz = headBand(root, h, 9.6, 0.7, gold, 0.6);
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.9, 0), new THREE.MeshPhysicalMaterial({ color: "#f472b6", roughness: 0.05, clearcoat: 1, flatShading: true }));
    gem.position.set(0, 9.9, fz + 0.4);
    gem.scale.set(1, 1.3, 0.6);
    root.add(gem);
  },
});

/** Captain Pip: a space-pirate kid with a star bandana, eyepatch, freckles and a gold earring. */
const pip = () => character({
  skin: "#e3b18e", skinShade: "#9a5e44", hair: "#ea580c", hairSheen: "#fdba74", iris: "#16a34a", irisDark: "#14532d",
  lip: "#b8655c", lashes: 0, hairstyle: "bandana", freckles: true,
  extras: (root, h, bumps) => {
    // Bandana: a cap over the crown with a star on the front and tails at the back
    const map = canvasTex(1024, 512, (x) => {
      x.fillStyle = "#1e3a8a";
      x.fillRect(0, 0, 1024, 512);
      x.fillStyle = "rgba(255,255,255,0.12)";
      for (let k = 0; k < 120; k++) { x.beginPath(); x.arc(rand(k + 4000) * 1024, rand(k + 4100) * 512, 6, 0, Math.PI * 2); x.fill(); }
    });
    const cloth = new THREE.MeshPhysicalMaterial({ map, roughness: 0.75, sheen: 1, sheenColor: new THREE.Color("#93c5fd") });
    const cap = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64, 0, Math.PI * 2, 0, Math.PI * 0.5), cloth);
    cap.position.copy(h.c).add(new THREE.Vector3(0, 0.8, -0.4));
    cap.scale.set(h.r.x + 1.0, h.r.y + 1.3, h.r.z + 0.8);
    cap.rotation.x = -0.32;
    root.add(cap);
    const star = emblem(starShape(1.6), 0.3, shiny("#fde047", 0.4));
    star.position.set(0, h.c.y + h.r.y - 1.2, 6.6);
    star.rotation.x = -0.75;
    root.add(star);
    bandTails(root, h, 6, cloth);
    // Eyepatch over the left eye (canonical +x) with its strap
    const black = shiny("#111111");
    const patch = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), black);
    place(patch, h, bumps, 4.2, 2.8, -0.9);
    patch.scale.set(2.9, 2.6, 0.9);
    root.add(patch);
    const strap = new THREE.Mesh(new THREE.TorusGeometry(1, 0.025, 8, 96), black);
    strap.position.set(0, 4.2, h.c.z);
    strap.rotation.set(Math.PI / 2, 0.28, 0);
    strap.scale.set(h.r.x + 0.5, h.r.z + 0.6, 10);
    root.add(strap);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.16, 12, 32), shiny("#f5c542", 0.9));
    ring.position.set(-11.6, -2.6, -1.6);
    ring.rotation.y = Math.PI / 2;
    root.add(ring);
  },
});

/** Gizmo: a round mint robot-cat mascot with LED whiskers, an antenna and a gear badge. */
function gizmo(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 1.8, -1.8), r: new THREE.Vector3(13.4, 13.6, 12.6) };
  const bumps: Bump[] = [{ x: 0, y: -3.2, rx: 5.6, ry: 4.2, amt: 1.4 }];
  const map = headTexture(h, "#34d399", (p) => {
    p.blob(0, -2.2, 9.0, 7.8, "rgba(16,120,90,0.85)", 0.06); // rim (drawn first, the plate covers its middle)
    p.blob(0, -2.2, 8.5, 7.3, "rgba(255,250,235,1)", 0.08); // cream face plate
    paintAO(p, 4.4, 3.6, 3.0, "rgba(16,90,70,0.2)");
  }, 0.02);
  const shell = new THREE.MeshPhysicalMaterial({ map, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1, sheen: 0.3, sheenColor: new THREE.Color("#d1fae5") });
  root.add(headMesh(h, shell, bumps));
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(3.6, 5.6, 4), shell);
    ear.position.set(s * 7.8, 13.4, -2.4);
    ear.rotation.set(0, Math.PI / 4, -s * 0.38);
    ear.scale.z = 0.6;
    const inner = new THREE.Mesh(new THREE.ConeGeometry(2.2, 3.6, 4), shiny("#fb7185"));
    inner.position.set(0, -0.4, 0.9);
    inner.scale.z = 0.4;
    ear.add(inner);
    root.add(ear);
    // LED whiskers
    for (let k = 0; k < 3; k++) {
      const bar = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 3.6, 4, 8), new THREE.MeshBasicMaterial({ color: "#67e8f9" }));
      const y = -2.4 - k * 1.1;
      bar.position.set(s * 6.4, y, sculptZ(h, bumps, s * 6.4, y) + 0.15);
      bar.rotation.z = Math.PI / 2 + s * (0.15 - k * 0.15);
      root.add(bar);
    }
  }
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), shiny("#f97316"));
  place(nose, h, bumps, 0, -0.6, -0.3);
  nose.scale.set(1.0, 0.75, 0.7);
  root.add(nose);
  const gear = emblem(gearShape(1.7), 0.35, shiny("#fbbf24", 0.7));
  place(gear, h, bumps, 0, 9.4, 0.1);
  root.add(gear);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 4.5, 12), shiny("#94a3b8", 0.9));
  rod.position.set(0, h.c.y + h.r.y + 1.8, h.c.z);
  const tip = emblem(starShape(1.3), 0.35, new THREE.MeshStandardMaterial({ color: "#fde047", emissive: "#facc15", emissiveIntensity: 1.2 }));
  tip.position.set(0, h.c.y + h.r.y + 4.6, h.c.z - 0.2);
  root.add(rod, tip);
  addBlush(root, h, bumps, 7.6, -1.6, 1.9);
  const rig = faceRig(root, h, bumps, {
    eyeX: 4.4, eyeY: 3.6, eyeR: 3.0, eye: { iris: "#06b6d4", irisDark: "#155e75", lidMat: shell, lashes: 0 },
    mouthY: -5.4, mouthW: 2.0, mouth: { tongue: "#f58ca0" },
  });
  return {
    root,
    update: (e, t) => {
      rig(e);
      tip.rotation.y = t * 1.5;
      (tip.material as THREE.MeshStandardMaterial).emissiveIntensity = 1 + Math.sin(t * 4) * 0.5;
    },
  };
}

/** Ronin: a grey samurai cat with a topknot, red headband and a scar over one eye. */
function ronin(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 2.0, -1.8), r: new THREE.Vector3(12.8, 13.4, 12.4) };
  const bumps: Bump[] = [
    { x: -1.9, y: -2.4, rx: 2.4, ry: 2.0, amt: 1.6 }, { x: 1.9, y: -2.4, rx: 2.4, ry: 2.0, amt: 1.6 },
    { x: -9.5, y: -3, rx: 3.5, ry: 4, amt: 1.0 }, { x: 9.5, y: -3, rx: 3.5, ry: 4, amt: 1.0 },
    { x: -4.4, y: 6.2, rx: 3, ry: 1.2, amt: 0.6 }, { x: 4.4, y: 6.2, rx: 3, ry: 1.2, amt: 0.6 },
  ];
  const map = headTexture(h, "#8d929c", (p) => {
    for (const sx of [-1, 1]) p.blob(sx * 2.0, -2.6, 2.9, 2.5, "rgba(235,236,240,1)", 0.3);
    p.blob(0, -5.6, 3.0, 1.8, "rgba(235,236,240,1)", 0.4);
    for (const sx of [-1, 1]) for (let k = 0; k < 3; k++) p.blob(sx * (9.8 + k * 0.3), 1.6 - k * 1.4, 1.9, 0.32, "rgba(60,64,72,0.85)", 0.4, sx * 0.25);
    // Scar across the right eye
    p.blob(-4.4, 3.4, 0.22, 3.2, "rgba(214,120,130,0.95)", 0.25, 0.35);
    paintAO(p, 4.4, 3.4, 2.7, "rgba(40,44,52,0.3)");
  });
  const fur = skin("#8d929c", { map, sheen: "#e5e7eb", bump: 0.4, rough: 0.78 });
  root.add(headMesh(h, fur, bumps, (q) => { if (q.y < h.c.y) q.x *= 1 + 0.06 * clamp01((h.c.y - q.y) / h.r.y); }));
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(3.4, 5.4, 40, 4), fur);
    ear.position.set(s * 7.8, 13.0, -2.6);
    ear.rotation.z = -s * 0.45;
    ear.scale.z = 0.55;
    const inner = new THREE.Mesh(new THREE.ConeGeometry(2.2, 3.8, 32), skin("#e9a6b4", { rough: 0.7 }));
    inner.position.set(0, -0.4, 0.9);
    inner.scale.z = 0.4;
    ear.add(inner);
    root.add(ear);
  }
  // Topknot and red hachimaki-style headband
  const dark = skin("#2b2f36", { sheen: "#6b7280", bump: 0.6, grain: "hair", rough: 0.6 });
  const knot = new THREE.Mesh(new THREE.SphereGeometry(2.2, 32, 24), dark);
  knot.position.set(0, h.c.y + h.r.y + 0.6, h.c.z - 2.5);
  knot.scale.set(1, 0.8, 1.4);
  const tie = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.35, 12, 32), shiny("#f8fafc"));
  tie.position.set(0, h.c.y + h.r.y - 0.4, h.c.z - 2.5);
  tie.rotation.x = Math.PI / 2;
  root.add(knot, tie);
  const red = skin("#dc2626", { sheen: "#fecaca", rough: 0.8 });
  headBand(root, h, 8.8, 2.0, red, 0.6);
  bandTails(root, h, 8.8, red, 1);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), skin("#3b3f47", { rough: 0.3, clearcoat: 0.9 }));
  place(nose, h, bumps, 0, -0.5, -0.35);
  nose.scale.set(1.15, 0.72, 0.7);
  root.add(nose);
  const rig = faceRig(root, h, bumps, {
    eyeX: 4.4, eyeY: 3.4, eyeR: 2.7, eye: { iris: "#eab308", irisDark: "#713f12", lidMat: fur, lashes: 0, catPupil: true },
    mouthY: -4.6, mouthW: 1.6, mouth: { tongue: "#f58ca0" },
    brows: { mat: dark, len: 2.4, thick: 0.45, y: 6.9, tilt: 0.3 },
  });
  return { root, update: (e) => void rig(e) };
}

export const AVATARS: Record<string, () => Avatar> = { gizmo, kaze, stella, ronin, pip, monster, pumpkin, robot };
