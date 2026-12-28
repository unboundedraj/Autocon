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

// ------------------------------------------------------------------ animal characters

function kitty(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 2.0, -1.8), r: new THREE.Vector3(12.8, 13.4, 12.4) };
  const bumps: Bump[] = [
    { x: -1.9, y: -2.4, rx: 2.4, ry: 2.0, amt: 1.6 }, { x: 1.9, y: -2.4, rx: 2.4, ry: 2.0, amt: 1.6 }, // whisker pads
    { x: 0, y: -5.3, rx: 2.0, ry: 1.4, amt: 0.7 }, // chin
    { x: -9.5, y: -3, rx: 3.5, ry: 4, amt: 1.0 }, { x: 9.5, y: -3, rx: 3.5, ry: 4, amt: 1.0 }, // cheek fluff
    { x: -4.4, y: 6.4, rx: 3, ry: 1.2, amt: 0.4 }, { x: 4.4, y: 6.4, rx: 3, ry: 1.2, amt: 0.4 }, // brow
    { x: 0, y: 0.8, rx: 1.2, ry: 2.6, amt: 0.5 }, // nose bridge
  ];
  const map = headTexture(h, "#f2a24a", (p) => {
    // Tabby stripes on the forehead and cheeks
    for (const dx of [-1.5, 0, 1.5]) p.blob(dx, 9.5, 0.45, 2.6, "rgba(176,88,24,0.85)", 0.5);
    for (const s of [-1, 1]) for (let k = 0; k < 3; k++) p.blob(s * (9.6 + k * 0.4), 1 - k * 1.3, 1.9, 0.35, "rgba(176,88,24,0.75)", 0.5, s * 0.25);
    // Cream muzzle, chin and inner cheeks
    for (const sx of [-1, 1]) p.blob(sx * 2.0, -2.6, 2.9, 2.5, "rgba(255,243,226,1)", 0.3);
    p.blob(0, -4.6, 2.6, 2.0, "rgba(255,243,226,1)", 0.35);
    p.blob(0, -6.0, 3.0, 1.6, "rgba(255,243,226,1)", 0.4);
    paintAO(p, 4.4, 3.4, 2.9, "rgba(140,60,10,0.3)");
    p.blob(0, -1.0, 1.6, 1.0, "rgba(120,50,10,0.25)", 0.9); // shadow under the nose
  });
  const fur = skin("#f2a24a", { map, sheen: "#ffd9a8", bump: 0.35, rough: 0.72, glow: "#ff7a1a" });
  root.add(headMesh(h, fur, bumps, (p) => { if (p.y < h.c.y) p.x *= 1 + 0.06 * clamp01((h.c.y - p.y) / h.r.y); }));
  for (const s of [-1, 1]) for (let k = 0; k < 3; k++) {
    const wsk = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.02, 7, 6), new THREE.MeshStandardMaterial({ color: "#fffaf0", roughness: 0.4 }));
    wsk.position.set(s * 5.4, -2.0 - k * 0.55, sculptZ(h, bumps, s * 2.6, -2.2) - 0.6);
    wsk.rotation.z = Math.PI / 2 + s * (0.12 - k * 0.12);
    wsk.rotation.y = -s * 0.28;
    root.add(wsk);
  }
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), skin("#f47a95", { rough: 0.3, clearcoat: 0.9 }));
  place(nose, h, bumps, 0, -0.5, -0.35);
  nose.scale.set(1.15, 0.72, 0.7);
  root.add(nose);
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(3.6, 6, 40, 4), fur);
    ear.position.set(s * 7.6, 13.0, -2.6);
    ear.rotation.z = -s * 0.42;
    ear.scale.z = 0.55;
    const inner = new THREE.Mesh(new THREE.ConeGeometry(2.4, 4.2, 32), skin("#f9a8b8", { sheen: "#ffe4ea", rough: 0.7 }));
    inner.position.set(0, -0.4, 1.0);
    inner.scale.z = 0.4;
    ear.add(inner);
    root.add(ear);
  }
  addBlush(root, h, bumps, 6.6, -1.4, 1.9);
  const rig = faceRig(root, h, bumps, {
    eyeX: 4.4, eyeY: 3.4, eyeR: 2.9, eye: { iris: "#7ccf5a", irisDark: "#2f6b1f", lidMat: fur, lashes: 5, lashColor: "#3b2414", catPupil: true },
    mouthY: -4.6, mouthW: 1.6, mouth: { tongue: "#f58ca0" },
  });
  return { root, update: (e) => void rig(e) };
}

function panda(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 1.6, -1.6), r: new THREE.Vector3(13.2, 13.2, 12.3) };
  const bumps: Bump[] = [
    { x: 0, y: -3.3, rx: 4.6, ry: 3.2, amt: 2.2 }, // muzzle
    { x: -8.5, y: -3.5, rx: 3.6, ry: 3.6, amt: 0.9 }, { x: 8.5, y: -3.5, rx: 3.6, ry: 3.6, amt: 0.9 }, // cheeks
    { x: -4.6, y: 6.0, rx: 2.8, ry: 1.3, amt: 0.35 }, { x: 4.6, y: 6.0, rx: 2.8, ry: 1.3, amt: 0.35 },
  ];
  const map = headTexture(h, "#f7f7f4", (p) => {
    for (const s of [-1, 1]) p.blob(s * 4.8, 2.4, 3.2, 4.2, "rgba(22,22,26,1)", 0.25, s * 0.55); // eye patches
    p.blob(0, -4.8, 2.8, 1.5, "rgba(120,120,125,0.25)", 0.9); // under-muzzle shadow
  }, 0.03);
  const white = skin("#f7f7f4", { map, sheen: "#ffffff", bump: 0.3, rough: 0.78, glow: "#c7d2fe" });
  const black = skin("#1b1b1f", { sheen: "#6b7280", bump: 0.3, rough: 0.8 });
  root.add(headMesh(h, white, bumps, (p) => { if (p.y < h.c.y) p.x *= 1 + 0.05 * clamp01((h.c.y - p.y) / h.r.y); }));
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(3.8, 40, 30), black);
    ear.position.set(s * 9, 11.6, -3);
    ear.scale.set(1, 1, 0.55);
    root.add(ear);
  }
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), skin("#111114", { rough: 0.25, clearcoat: 1 }));
  place(nose, h, bumps, 0, -1.7, -0.45);
  nose.scale.set(1.55, 0.95, 0.85);
  root.add(nose);
  addBlush(root, h, bumps, 7.6, -2.6, 1.7);
  const rig = faceRig(root, h, bumps, {
    eyeX: 4.6, eyeY: 2.7, eyeR: 2.3, eye: { iris: "#6b4a2e", irisDark: "#2a1a0e", lidMat: black, lashes: 0 },
    mouthY: -5.3, mouthW: 1.5, mouth: { tongue: "#f58ca0" },
  });
  return { root, update: (e) => void rig(e) };
}

function puppy(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 2.0, -1.8), r: new THREE.Vector3(12.6, 13.6, 12.4) };
  const bumps: Bump[] = [
    { x: 0, y: -3.0, rx: 5.0, ry: 3.8, amt: 3.0 }, // snout
    { x: 0, y: 0.6, rx: 2.2, ry: 2.6, amt: 0.9 }, // bridge
    { x: -4.4, y: 6.2, rx: 2.6, ry: 1.3, amt: 0.6 }, { x: 4.4, y: 6.2, rx: 2.6, ry: 1.3, amt: 0.6 }, // brows
  ];
  const map = headTexture(h, "#c98d52", (p) => {
    p.blob(4.4, 3.4, 4.2, 4.0, "rgba(118,70,32,0.9)", 0.6); // patch over one eye
    p.blob(0, -3.4, 5.8, 4.6, "rgba(246,227,200,1)", 0.5); // cream snout
    p.blob(0, 7.5, 1.2, 4, "rgba(246,227,200,0.8)", 0.7); // blaze on the forehead
    paintAO(p, 4.4, 3.2, 2.6, "rgba(90,50,20,0.25)");
  });
  const fur = skin("#c98d52", { map, sheen: "#f5d1a8", bump: 0.4, rough: 0.75, glow: "#ff9a4a" });
  root.add(headMesh(h, fur, bumps));
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 30), skin("#1a1412", { rough: 0.18, clearcoat: 1 }));
  place(nose, h, bumps, 0, -1.1, -0.5);
  nose.scale.set(1.75, 1.2, 1.05);
  root.add(nose);
  const earMat = skin("#6b3f1d", { sheen: "#c08457", bump: 0.4, rough: 0.8 });
  const ears = ([-1, 1] as const).map((s) => {
    const pivot = new THREE.Group();
    pivot.position.set(s * 9.8, 9.6, -2);
    const ear = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 30), earMat);
    ear.scale.set(2.8, 6.4, 1.15);
    ear.position.set(s * 1.2, -5, 0);
    pivot.add(ear);
    pivot.rotation.z = s * 0.25;
    root.add(pivot);
    return pivot;
  });
  addBlush(root, h, bumps, 7.2, -2.2, 1.8);
  const rig = faceRig(root, h, bumps, {
    eyeX: 4.4, eyeY: 3.2, eyeR: 2.6, eye: { iris: "#8a5a2b", irisDark: "#2d1a0c", lidMat: fur, lashes: 0 },
    mouthY: -5.9, mouthW: 1.8, mouth: { tongue: "#f06a86" },
    brows: { mat: earMat, len: 2.0, thick: 0.4, y: 6.8 },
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

function ghost(): Avatar {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const h: Ellipsoid = { c: new THREE.Vector3(0, 2.4, -1.4), r: new THREE.Vector3(12, 14.4, 12.2) };
  const mat = new THREE.MeshPhysicalMaterial({ color: "#f4f7ff", roughness: 0.35, sheen: 1, sheenColor: new THREE.Color("#c7d2fe"), emissive: "#9fb4ff", emissiveIntensity: 0.12, clearcoat: 0.4 });
  body.add(headMesh(h, mat, [], (p) => {
    // Wavy hem under the chin
    if (p.y < h.c.y - h.r.y * 0.75) p.y += Math.sin(Math.atan2(p.x, p.z) * 7) * 0.8;
  }));
  const black = new THREE.MeshPhysicalMaterial({ color: "#07070c", roughness: 0.08, clearcoat: 1 });
  const eyes = ([1, -1] as const).map((s) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), black);
    place(m, h, [], s * 3.8, 3.4, 0.25, 0.3);
    m.scale.set(1.9, 3.0, 0.6);
    m.userData.base = m.position.clone();
    body.add(m);
    return m;
  });
  const mouth = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), black);
  place(mouth, h, [], 0, -4.2, 0.2, 0.3);
  const mBase = mouth.position.clone();
  body.add(mouth);
  addBlush(body, h, [], 6.8, -0.8, 1.7, "#a5b4fc");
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

// ------------------------------------------------------------------ human characters (Memoji-style)

type HumanStyle = {
  skin: string; skinShade: string; hair: string; hairSheen: string;
  iris: string; irisDark: string; lip: string; lashes: number;
  hairstyle: "bun" | "quiff" | "long" | "afro" | "slick" | "messy";
  freckles?: boolean; glasses?: boolean; beard?: boolean;
  /** Pointed fangs over the lower lip (vampire). */
  fangs?: boolean;
  /** Glossy, wet-look hair (slicked back). */
  glossyHair?: boolean;
  /** Extra skin painting (wrinkles, stitches, …). */
  paint?: (p: Painter) => void;
  glassesColor?: string;
};

/** Sculpted hair built from smooth clumps over the head; always covers the scalp and ears fully. */
function buildHair(root: THREE.Group, h: Ellipsoid, st: HumanStyle) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: st.hair, roughness: st.glossyHair ? 0.22 : 0.42, sheen: 1, sheenRoughness: 0.3, sheenColor: new THREE.Color(st.hairSheen),
    bumpMap: grain(st.hairstyle === "afro" ? "fur" : "hair"), bumpScale: st.hairstyle === "afro" ? 1.4 : 0.8,
    clearcoat: st.glossyHair ? 1 : 0.3, clearcoatRoughness: st.glossyHair ? 0.15 : 0.4,
  });
  const lump = (x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0, rz = 0) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.rotation.set(rx, 0, rz);
    root.add(m);
    return m;
  };
  // Scalp cap over the top and back, down past the ears; front edge forms the hairline.
  const cap = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64, 0, Math.PI * 2, 0, Math.PI * 0.45), mat);
  cap.position.copy(h.c).add(new THREE.Vector3(0, 0.6, -0.6));
  cap.scale.set(h.r.x + 0.9, h.r.y + 1.2, h.r.z + 0.6);
  cap.rotation.x = -0.3; // tilt back so the hairline sits high on the forehead, above the brows
  root.add(cap);
  lump(0, h.c.y + 2, h.c.z - 3.5, h.r.x - 0.2, h.r.y * 0.95, h.r.z * 0.85); // back of the head (ears stay visible)
  if (st.hairstyle === "afro") {
    // A big rounded volume behind and above the face, covered in small curls.
    const ac = new THREE.Vector3(0, h.c.y + 4.5, h.c.z - 4), ar = new THREE.Vector3(h.r.x + 3.6, h.r.y + 1.2, h.r.z + 1.2);
    lump(ac.x, ac.y, ac.z, ar.x, ar.y, ar.z);
    for (let k = 0; k < 140; k++) {
      const th = Math.acos(1 - 2 * rand(k + 1200)), ph = rand(k + 1300) * Math.PI * 2;
      const d = new THREE.Vector3(Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph));
      if (d.z > 0.55 && d.y < 0.45) continue; // keep curls off the face
      const r = 1.4 + rand(k + 1400) * 1.2;
      lump(ac.x + d.x * ar.x, ac.y + d.y * ar.y, ac.z + d.z * ar.z, r, r, r);
    }
  } else if (st.hairstyle === "slick") {
    lump(0, h.c.y + h.r.y - 1.0, 1.6, 7.2, 2.2, 6.4, -0.25, 0); // swept-back crown
  } else if (st.hairstyle === "messy") {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const x = Math.cos(a) * h.r.x * 0.62, z = h.c.z + Math.sin(a) * h.r.z * 0.55;
      const m = lump(x, h.c.y + h.r.y - 1.2 + rand(k + 1500) * 1.4, z, 1.6, 3.4 + rand(k + 1600) * 1.4, 1.6, (rand(k + 1700) - 0.5) * 0.9, (rand(k + 1800) - 0.5) * 1.1);
      m.scale.multiplyScalar(0.9 + rand(k + 1900) * 0.4);
    }
  } else if (st.hairstyle === "quiff") {
    lump(0.6, h.c.y + h.r.y - 0.6, 4.4, 6.2, 3.0, 4.2, -0.5, -0.12);
    lump(-3.6, h.c.y + h.r.y - 1.6, 3.0, 4.4, 2.4, 3.6, -0.4, 0.3);
    lump(4.2, h.c.y + h.r.y - 1.8, 2.6, 4.0, 2.2, 3.6, -0.4, -0.3);
  } else if (st.hairstyle === "bun") {
    lump(0, h.c.y + h.r.y + 2.6, -3.2, 4.4, 4.0, 4.2);
    lump(0, h.c.y + h.r.y + 0.2, -2.6, 3.2, 1.2, 3.0); // bun base
    lump(-5.5, h.c.y + h.r.y - 3.4, 4.6, 4.6, 2.2, 2.6, -0.3, 0.55); // swept fringe
    lump(4.8, h.c.y + h.r.y - 3.8, 4.4, 4.0, 2.0, 2.4, -0.3, -0.5);
  } else {
    lump(0, h.c.y + h.r.y - 2.4, 5.6, 7.6, 2.8, 3.2, -0.6, 0); // bangs
    for (const s of [-1, 1]) {
      lump(s * (h.r.x - 0.2), h.c.y - 4, h.c.z - 0.5, 3.0, 11.5, 5.5, 0, s * 0.06); // side curtains
      lump(s * (h.r.x - 2.5), h.c.y - 13, h.c.z - 2.4, 3.6, 5, 4.6, 0, -s * 0.2); // ends on the shoulders
    }
  }
  return mat;
}

function human(st: HumanStyle): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 1.6, -1.6), r: new THREE.Vector3(11.6, 13.2, 12.1) };
  const bumps: Bump[] = [
    { x: 0, y: -0.6, rx: 1.4, ry: 2.4, amt: 1.3 }, // nose
    { x: 0, y: -1.9, rx: 1.3, ry: 0.9, amt: 0.6 }, // nose tip
    { x: -4.8, y: -2.6, rx: 2.8, ry: 2.4, amt: 0.55 }, { x: 4.8, y: -2.6, rx: 2.8, ry: 2.4, amt: 0.55 }, // cheeks
    { x: 0, y: -8.2, rx: 2.6, ry: 1.6, amt: 0.6 }, // chin
    { x: -4.2, y: 5.6, rx: 3, ry: 1.1, amt: 0.35 }, { x: 4.2, y: 5.6, rx: 3, ry: 1.1, amt: 0.35 }, // brow ridge
    { x: -4.2, y: 2.6, rx: 2.4, ry: 1.8, amt: -0.4 }, { x: 4.2, y: 2.6, rx: 2.4, ry: 1.8, amt: -0.4 }, // eye sockets
  ];
  const map = headTexture(h, st.skin, (p) => {
    paintAO(p, 4.2, 2.8, 2.3, rgba(st.skinShade, 0.35));
    for (const s of [-1, 1]) p.blob(s * 4.6, -3.2, 2.6, 1.8, "rgba(255,120,130,0.22)", 0.9); // natural flush
    p.blob(0, -3.3, 1.5, 0.7, rgba(st.skinShade, 0.35), 0.9); // under the nose
    p.blob(0, -7.0, 2.2, 0.9, rgba(st.skinShade, 0.25), 0.9); // under the lip
    st.paint?.(p);
    if (st.freckles) for (let k = 0; k < 40; k++) {
      const s = k % 2 ? 1 : -1;
      p.blob(s * (2.6 + rand(k) * 4), -0.8 - rand(k + 7) * 2.8, 0.14, 0.14, "rgba(150,80,40,0.55)", 0.4);
    }
    if (st.beard) {
      // Short stubble: fine dots along the jaw, chin and upper lip, clear of the lips
      for (let k = 0; k < 2600; k++) {
        const ax = (rand(k + 300) - 0.5) * 17, ay = -2.5 - rand(k + 400) * 8.5;
        const onLip = Math.abs(ax) < 3.1 && ay < -4.4 && ay > -6.4;
        const jaw = Math.abs(ax) > 5.5 || ay < -6.6 || (Math.abs(ax) < 3.4 && ay > -4.4 && ay < -3.4);
        if (jaw && !onLip) p.blob(ax, ay, 0.07, 0.11, rgba(st.hair, 0.55), 0.5);
      }
    }
  }, 0.025);
  const skinMat = skin(st.skin, { map, sheen: "#ffe4d6", rough: 0.55, bump: 0.15, grain: "skin", glow: "#ff6a4a" });
  root.add(headMesh(h, skinMat, bumps, (p) => {
    // Narrower jaw and a softly squared chin
    if (p.y < h.c.y) p.x *= 1 - 0.13 * clamp01((h.c.y - p.y) / h.r.y);
  }));
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), skinMat);
    ear.position.set(s * 11.2, 0.6, -2.4);
    ear.scale.set(1.0, 2.6, 1.9);
    ear.rotation.y = s * 0.3;
    root.add(ear);
  }
  const hairMat = buildHair(root, h, st);
  if (st.glasses) {
    const frame = new THREE.MeshPhysicalMaterial({ color: st.glassesColor ?? "#1f2937", roughness: 0.3, clearcoat: 1, metalness: st.glassesColor ? 0.6 : 0 });
    const glass = new THREE.MeshPhysicalMaterial({ color: "#dbeafe", transparent: true, opacity: 0.12, roughness: 0, clearcoat: 1, envMapIntensity: 2.5, depthWrite: false });
    const gz = sculptZ(h, bumps, 4.2, 2.8) + 2.2;
    for (const s of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(2.9, 0.28, 16, 48), frame);
      ring.position.set(s * 4.3, 2.8, gz);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(2.85, 48), glass);
      lens.position.copy(ring.position);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, 9), frame);
      arm.position.set(s * 7.4, 2.9, gz - 4.6);
      arm.rotation.y = s * 0.12;
      root.add(ring, lens, arm);
    }
    const bridge = new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.22, 10, 24, Math.PI), frame);
    bridge.position.set(0, 3.1, gz + 0.1);
    root.add(bridge);
  }
  const rig = faceRig(root, h, bumps, {
    eyeX: 4.2, eyeY: 2.8, eyeR: 2.2,
    eye: { iris: st.iris, irisDark: st.irisDark, lidMat: skinMat, lashes: st.lashes, lashColor: "#17120f" },
    mouthY: -5.3, mouthW: 2.1, mouth: { lip: st.lip, lipW: 0.34, tongue: "#e8697e" },
    brows: { mat: hairMat, len: 2.6, thick: 0.36, y: 6.1, tilt: st.fangs ? 0.3 : 0.08 },
  });
  if (!st.fangs) return { root, update: (e) => void rig(e) };
  // Fangs ride on the upper lip at the mouth corners
  const fangMat = new THREE.MeshPhysicalMaterial({ color: "#fffdf7", roughness: 0.2, clearcoat: 1 });
  const fangs = ([-1, 1] as const).map((s) => {
    const f = new THREE.Mesh(new THREE.ConeGeometry(0.3, 1.25, 16), fangMat);
    f.rotation.x = Math.PI;
    root.add(f);
    return { f, s };
  });
  return {
    root,
    update: (raw) => {
      const e = rig(raw);
      const w = 2.1 * (1 + e.smile * 0.35 - e.pucker * 0.45);
      const curve = (e.smile - e.frown * 0.8) * 0.22 * (1 - e.jaw * 0.6);
      for (const { f, s } of fangs) {
        const x = s * w * 0.42, y = -5.3 + 0.16 * 0.35 + curve * 0.42 ** 2 * w - 0.55;
        f.position.set(x, y, sculptZ(h, bumps, x, y) + 0.25);
      }
    },
  };
}

const sunny = () => human({
  skin: "#f2c4a0", skinShade: "#b8735a", hair: "#6b3a1f", hairSheen: "#c2814f", iris: "#5aa0d8", irisDark: "#1e4f7a",
  lip: "#d9687a", lashes: 7, hairstyle: "bun", freckles: true,
});
const leo = () => human({
  skin: "#c98f68", skinShade: "#7a4a32", hair: "#1f1a17", hairSheen: "#6b5a4f", iris: "#6b4a2e", irisDark: "#2a1a0e",
  lip: "#a8615a", lashes: 0, hairstyle: "quiff", glasses: true, beard: true,
});
const zoe = () => human({
  skin: "#8d5a3b", skinShade: "#4a2a18", hair: "#2b1a12", hairSheen: "#8a5a3c", iris: "#5a3a1e", irisDark: "#1f120a",
  lip: "#9c4a52", lashes: 8, hairstyle: "long",
});

const max = () => human({
  skin: "#6e4430", skinShade: "#3a2015", hair: "#1a1210", hairSheen: "#5a4030", iris: "#4a2e18", irisDark: "#1a0f08",
  lip: "#7a3e3a", lashes: 0, hairstyle: "afro",
});
const nana = () => human({
  skin: "#efc6aa", skinShade: "#a8705a", hair: "#d7d7dc", hairSheen: "#ffffff", iris: "#6b8fa8", irisDark: "#2c4a60",
  lip: "#c06a78", lashes: 4, hairstyle: "bun", glasses: true, glassesColor: "#b08d57",
  paint: (p) => {
    // Soft laugh lines and crow's feet
    for (const s of [-1, 1]) {
      p.blob(s * 3.2, -3.6, 0.25, 1.6, "rgba(150,90,70,0.35)", 0.6, s * 0.35);
      for (let k = 0; k < 3; k++) p.blob(s * (7.2 + k * 0.2), 3.4 - k * 0.6, 0.9, 0.12, "rgba(150,90,70,0.3)", 0.5, s * (0.2 - k * 0.25));
    }
  },
});
const vlad = () => human({
  skin: "#e9e4ea", skinShade: "#7d6b86", hair: "#0d0b10", hairSheen: "#4b3b5c", iris: "#dc2626", irisDark: "#450a0a",
  lip: "#6b1020", lashes: 3, hairstyle: "slick", glossyHair: true, fangs: true,
  paint: (p) => {
    for (const s of [-1, 1]) p.blob(s * 4.2, 1.2, 2.6, 1.0, "rgba(80,40,90,0.35)", 0.8); // shadowed eyes
    p.blob(0, 9.6, 1.0, 1.4, "rgba(13,11,16,1)", 0.3); // widow's peak
  },
});
const zombie = () => human({
  skin: "#9db58c", skinShade: "#4a5e3c", hair: "#3b3226", hairSheen: "#6b5a42", iris: "#d9e0c8", irisDark: "#7a8566",
  lip: "#5e6e58", lashes: 0, hairstyle: "messy",
  paint: (p) => {
    for (const s of [-1, 1]) p.blob(s * 4.2, 2.0, 2.8, 1.6, "rgba(60,40,60,0.45)", 0.7); // sunken eyes
    p.blob(5.5, -4.5, 2.2, 1.4, "rgba(120,40,40,0.35)", 0.7); // bruise
    // Stitched scar across the forehead and cheek
    p.x.save();
    p.x.strokeStyle = "rgba(60,20,20,0.85)";
    p.x.lineWidth = 3;
    for (const [x0, y0, x1, y1] of [[-6, 7.5, 2, 5.5], [-7.5, -1, -5, -6]] as const) {
      p.blob((x0 + x1) / 2, (y0 + y1) / 2, Math.hypot(x1 - x0, y1 - y0) / 2, 0.18, "rgba(120,40,40,0.8)", 0.3, Math.atan2(-(y1 - y0), x1 - x0));
      for (let k = 0; k <= 6; k++) {
        const t = k / 6, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
        p.blob(x, y, 0.08, 0.55, "rgba(30,15,15,0.9)", 0.2, Math.atan2(-(y1 - y0), x1 - x0) + Math.PI / 2);
      }
    }
    p.x.restore();
  },
});

/** Round ears with a lighter inner disc (bear, tiger, koala, …). */
function roundEars(root: THREE.Group, outer: THREE.Material, inner: THREE.Material | null, x: number, y: number, r: number, z = -2.6) {
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(r, 40, 30), outer);
    ear.position.set(s * x, y, z);
    ear.scale.set(1, 1, 0.55);
    root.add(ear);
    if (inner) {
      const inn = new THREE.Mesh(new THREE.SphereGeometry(r * 0.62, 32, 24), inner);
      inn.position.set(s * x * 0.98, y - r * 0.08, z + r * 0.38);
      inn.scale.set(1, 1, 0.35);
      root.add(inn);
    }
  }
}

function bunny(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 1.8, -1.8), r: new THREE.Vector3(12.6, 13.4, 12.4) };
  const bumps: Bump[] = [
    { x: -1.8, y: -2.4, rx: 2.3, ry: 1.9, amt: 1.4 }, { x: 1.8, y: -2.4, rx: 2.3, ry: 1.9, amt: 1.4 },
    { x: -9, y: -3, rx: 3.6, ry: 4, amt: 1.0 }, { x: 9, y: -3, rx: 3.6, ry: 4, amt: 1.0 },
  ];
  const map = headTexture(h, "#e9e6ef", (p) => {
    for (const sx of [-1, 1]) p.blob(sx * 1.9, -2.6, 2.7, 2.3, "rgba(255,255,255,1)", 0.35);
    p.blob(0, 8.5, 3, 4, "rgba(200,190,215,0.6)", 0.8);
    paintAO(p, 4.6, 3.2, 2.8, "rgba(110,90,130,0.25)");
  }, 0.03);
  const fur = skin("#e9e6ef", { map, sheen: "#ffffff", bump: 0.35, rough: 0.78, glow: "#e9d5ff" });
  root.add(headMesh(h, fur, bumps, (q) => { if (q.y < h.c.y) q.x *= 1 + 0.05 * clamp01((h.c.y - q.y) / h.r.y); }));
  const pink = skin("#f9a8c0", { sheen: "#ffe4ec", rough: 0.6 });
  for (const s of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(s * 4.2, h.c.y + h.r.y - 2.5, -3);
    pivot.rotation.z = -s * 0.18;
    const ear = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 30), fur);
    ear.scale.set(2.3, 8.2, 1.3);
    ear.position.y = 7;
    const inner = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), pink);
    inner.scale.set(1.3, 6.6, 0.5);
    inner.position.set(0, 7, 0.95);
    pivot.add(ear, inner);
    root.add(pivot);
  }
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), skin("#f47a95", { rough: 0.3, clearcoat: 0.9 }));
  place(nose, h, bumps, 0, -0.9, -0.3);
  nose.scale.set(0.95, 0.65, 0.6);
  root.add(nose);
  // Buck teeth hanging from the top of the mouth
  const teeth = new THREE.Group();
  for (const s of [-1, 1]) {
    const tooth = new THREE.Mesh(new RoundedBoxGeometry(0.9, 1.4, 0.4, 2, 0.15), new THREE.MeshPhysicalMaterial({ color: "#fffdf6", roughness: 0.2, clearcoat: 1 }));
    tooth.position.x = s * 0.48;
    teeth.add(tooth);
  }
  root.add(teeth);
  addBlush(root, h, bumps, 6.8, -1.6, 1.8);
  const rig = faceRig(root, h, bumps, {
    eyeX: 4.6, eyeY: 3.2, eyeR: 2.8, eye: { iris: "#a855f7", irisDark: "#4c1d95", lidMat: fur, lashes: 6, lashColor: "#3b3046" },
    mouthY: -4.5, mouthW: 1.4, mouth: { tongue: "#f58ca0", teeth: false },
  });
  return {
    root,
    update: (raw) => {
      const e = rig(raw);
      const y = -4.5 + 0.16 * 0.35 - 0.55;
      teeth.position.set(0, y, sculptZ(h, bumps, 0, y) + 0.2);
      teeth.scale.y = 1 + e.jaw * 0.2;
    },
  };
}

function bear(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 1.6, -1.8), r: new THREE.Vector3(13.2, 13.2, 12.4) };
  const bumps: Bump[] = [
    { x: 0, y: -3.0, rx: 4.6, ry: 3.4, amt: 2.6 },
    { x: -4.4, y: 6.0, rx: 2.6, ry: 1.2, amt: 0.4 }, { x: 4.4, y: 6.0, rx: 2.6, ry: 1.2, amt: 0.4 },
  ];
  const map = headTexture(h, "#8b5a34", (p) => {
    p.blob(0, -3.4, 5.0, 4.0, "rgba(214,170,120,1)", 0.45);
    paintAO(p, 4.6, 3.0, 2.4, "rgba(50,25,10,0.3)");
  });
  const fur = skin("#8b5a34", { map, sheen: "#d8a878", bump: 0.45, rough: 0.8, glow: "#a0602a" });
  root.add(headMesh(h, fur, bumps));
  roundEars(root, fur, skin("#d6aa78", { sheen: "#f5d6b0", rough: 0.8 }), 9, 11, 3.4);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), skin("#1c1310", { rough: 0.2, clearcoat: 1 }));
  place(nose, h, bumps, 0, -1.4, -0.4);
  nose.scale.set(1.6, 1.0, 0.9);
  root.add(nose);
  addBlush(root, h, bumps, 7.4, -2.4, 1.8, "#ff7b7b");
  const rig = faceRig(root, h, bumps, {
    eyeX: 4.6, eyeY: 3.0, eyeR: 2.3, eye: { iris: "#5a3a1e", irisDark: "#1f120a", lidMat: fur, lashes: 0 },
    mouthY: -5.4, mouthW: 1.7, mouth: { tongue: "#f06a86" },
    brows: { mat: skin("#5a3a1e", { rough: 0.9 }), len: 1.8, thick: 0.4, y: 6.4 },
  });
  return { root, update: (e) => void rig(e) };
}

function lion(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 1.4, -1.6), r: new THREE.Vector3(12.4, 13.2, 12.4) };
  const bumps: Bump[] = [
    { x: 0, y: -2.8, rx: 4.4, ry: 3.2, amt: 2.4 },
    { x: 0, y: 1.0, rx: 2.0, ry: 3.0, amt: 1.0 },
    { x: -4.4, y: 6.0, rx: 2.8, ry: 1.2, amt: 0.6 }, { x: 4.4, y: 6.0, rx: 2.8, ry: 1.2, amt: 0.6 },
  ];
  const map = headTexture(h, "#e0a548", (p) => {
    p.blob(0, -3.4, 4.6, 3.6, "rgba(250,236,210,1)", 0.45);
    paintAO(p, 4.4, 3.1, 2.5, "rgba(120,60,10,0.3)");
  });
  const fur = skin("#e0a548", { map, sheen: "#ffd89a", bump: 0.4, rough: 0.78, glow: "#ff9a2e" });
  root.add(headMesh(h, fur, bumps));
  // Mane: two rings of shaggy clumps framing the face
  const mane = skin("#a8561c", { sheen: "#f0a050", bump: 0.9, grain: "hair", rough: 0.85 });
  const mane2 = skin("#7a3a12", { sheen: "#d08040", bump: 0.9, grain: "hair", rough: 0.85 });
  for (const [ring, n, rad, z, mat] of [[0, 26, 4.2, -3.2, mane], [1, 22, 5.2, -6.5, mane2]] as const) {
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + ring * 0.12;
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), mat);
      const rr = rad * (0.85 + rand(k + ring * 50) * 0.35);
      m.position.set(Math.cos(a) * (h.r.x + 1.2 + ring * 2), h.c.y + Math.sin(a) * (h.r.y + 1.2 + ring * 2), z);
      m.scale.set(rr, rr * 1.2, rr * 0.8);
      m.rotation.z = a;
      root.add(m);
    }
  }
  roundEars(root, fur, skin("#f3d6a8", { rough: 0.8 }), 8.2, 11.4, 2.8, -1.4);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), skin("#7a3e2c", { rough: 0.3, clearcoat: 0.8 }));
  place(nose, h, bumps, 0, -1.1, -0.45);
  nose.scale.set(1.5, 0.95, 0.85);
  root.add(nose);
  const rig = faceRig(root, h, bumps, {
    eyeX: 4.4, eyeY: 3.1, eyeR: 2.4, eye: { iris: "#d9a020", irisDark: "#6b3e05", lidMat: fur, lashes: 4, lashColor: "#3b2414" },
    mouthY: -5.2, mouthW: 1.8, mouth: { tongue: "#e8607a" },
    brows: { mat: mane2, len: 2.2, thick: 0.45, y: 6.6 },
  });
  return { root, update: (e) => void rig(e) };
}

function tiger(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 1.8, -1.8), r: new THREE.Vector3(13, 13.4, 12.4) };
  const bumps: Bump[] = [
    { x: -1.9, y: -2.5, rx: 2.4, ry: 2.0, amt: 1.6 }, { x: 1.9, y: -2.5, rx: 2.4, ry: 2.0, amt: 1.6 },
    { x: -9.5, y: -3, rx: 3.6, ry: 4, amt: 1.2 }, { x: 9.5, y: -3, rx: 3.6, ry: 4, amt: 1.2 },
    { x: -4.4, y: 6.2, rx: 2.8, ry: 1.2, amt: 0.5 }, { x: 4.4, y: 6.2, rx: 2.8, ry: 1.2, amt: 0.5 },
  ];
  const map = headTexture(h, "#ee8a2a", (p) => {
    for (const sx of [-1, 1]) {
      p.blob(sx * 2.0, -2.8, 3.0, 2.6, "rgba(255,248,238,1)", 0.3);
      p.blob(sx * 9.5, -3.5, 3.0, 3.6, "rgba(255,248,238,0.95)", 0.4);
      p.blob(sx * 4.4, 5.6, 1.8, 1.0, "rgba(255,248,238,0.9)", 0.4); // light patch over each eye
      for (let k = 0; k < 4; k++) p.blob(sx * (10.4 - k * 0.3), 4 - k * 2.2, 2.4, 0.38, "rgba(25,18,15,0.95)", 0.35, sx * (0.35 - k * 0.12));
    }
    for (const [dx, len] of [[0, 3.2], [-1.6, 2.4], [1.6, 2.4], [-3, 1.8], [3, 1.8]] as const) p.blob(dx, 10.5 - Math.abs(dx) * 0.4, 0.4, len, "rgba(25,18,15,0.95)", 0.35);
    paintAO(p, 4.4, 3.3, 2.7, "rgba(110,40,0,0.3)");
  });
  const fur = skin("#ee8a2a", { map, sheen: "#ffd0a0", bump: 0.4, rough: 0.75, glow: "#ff7a1a" });
  root.add(headMesh(h, fur, bumps, (q) => { if (q.y < h.c.y) q.x *= 1 + 0.06 * clamp01((h.c.y - q.y) / h.r.y); }));
  roundEars(root, skin("#2a1d16", { rough: 0.8 }), skin("#fff5ea", { rough: 0.8 }), 8.4, 12.2, 3.0, -2.2);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), skin("#e07a8a", { rough: 0.3, clearcoat: 0.9 }));
  place(nose, h, bumps, 0, -0.6, -0.35);
  nose.scale.set(1.25, 0.8, 0.75);
  root.add(nose);
  const rig = faceRig(root, h, bumps, {
    eyeX: 4.4, eyeY: 3.3, eyeR: 2.7, eye: { iris: "#e5b02a", irisDark: "#7a4a05", lidMat: fur, lashes: 4, lashColor: "#2a1d16" },
    mouthY: -4.8, mouthW: 1.7, mouth: { tongue: "#f0708a" },
  });
  return { root, update: (e) => void rig(e) };
}

function frog(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 1.6, -1.6), r: new THREE.Vector3(13.8, 13.2, 12.2) };
  const bumps: Bump[] = [
    { x: -5.2, y: 7.0, rx: 3.6, ry: 3.0, amt: 2.6 }, { x: 5.2, y: 7.0, rx: 3.6, ry: 3.0, amt: 2.6 }, // eye domes
    { x: -8.5, y: -3, rx: 3.5, ry: 3, amt: 0.6 }, { x: 8.5, y: -3, rx: 3.5, ry: 3, amt: 0.6 },
  ];
  const map = headTexture(h, "#5cb85c", (p) => {
    p.blob(0, -6.5, 8, 3.6, "rgba(220,240,170,1)", 0.5); // pale belly-coloured chin
    for (let k = 0; k < 14; k++) p.blob((rand(k + 2000) - 0.5) * 18, 3 + rand(k + 2100) * 7, 0.5 + rand(k) * 0.6, 0.5 + rand(k) * 0.6, "rgba(40,110,40,0.6)", 0.3);
    for (const s of [-1, 1]) p.blob(s * 1.2, 0.6, 0.35, 0.25, "rgba(20,60,20,0.9)", 0.3); // nostrils
  });
  const skinMat = skin("#5cb85c", { map, sheen: "#b8f0a0", rough: 0.35, clearcoat: 0.6, bump: 0.1, grain: "skin", glow: "#22c55e" });
  root.add(headMesh(h, skinMat, bumps, (q) => { q.x *= 1 + 0.05 * clamp01((h.c.y - q.y) / h.r.y); }));
  addBlush(root, h, bumps, 8.4, -2.2, 2.0, "#ff7aa2");
  const rig = faceRig(root, h, bumps, {
    eyeX: 5.2, eyeY: 7.4, eyeR: 2.9, eye: { iris: "#e8c547", irisDark: "#6b4f05", lidMat: skinMat, lashes: 0 },
    mouthY: -3.6, mouthW: 4.2, mouth: { tongue: "#f06a86", teeth: false, inside: "#8a1a30" },
  });
  return { root, update: (e) => void rig(e) };
}

function koala(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 1.4, -1.8), r: new THREE.Vector3(13, 13, 12.4) };
  const bumps: Bump[] = [
    { x: 0, y: -0.8, rx: 2.6, ry: 3.6, amt: 2.4 }, // the big nose sits on a raised bridge
    { x: -8.6, y: -3.4, rx: 3.6, ry: 3.4, amt: 0.9 }, { x: 8.6, y: -3.4, rx: 3.6, ry: 3.4, amt: 0.9 },
  ];
  const map = headTexture(h, "#9aa1ab", (p) => {
    p.blob(0, -6.2, 6, 3, "rgba(240,240,242,1)", 0.5);
    paintAO(p, 4.8, 3.6, 2.2, "rgba(40,45,55,0.3)");
  });
  const fur = skin("#9aa1ab", { map, sheen: "#e5e7eb", bump: 0.5, rough: 0.85 });
  root.add(headMesh(h, fur, bumps));
  // Big fluffy ears
  const fluff = skin("#f3f4f6", { sheen: "#ffffff", bump: 0.9, grain: "fur", rough: 0.9 });
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(5.2, 40, 30), fur);
    ear.position.set(s * 11.6, 8.6, -3);
    ear.scale.set(1, 0.95, 0.6);
    const inner = new THREE.Mesh(new THREE.SphereGeometry(3.6, 32, 24), fluff);
    inner.position.set(s * 11.2, 8.4, -1.4);
    inner.scale.set(1, 1, 0.5);
    root.add(ear, inner);
  }
  const nose = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 30), skin("#1f2128", { rough: 0.25, clearcoat: 0.9 }));
  place(nose, h, bumps, 0, -1.2, -0.8);
  nose.scale.set(2.2, 2.9, 1.5);
  root.add(nose);
  addBlush(root, h, bumps, 7.6, -2.6, 1.8);
  const rig = faceRig(root, h, bumps, {
    eyeX: 4.9, eyeY: 3.6, eyeR: 2.0, eye: { iris: "#3b2a1a", irisDark: "#120a05", lidMat: fur, lashes: 3, lashColor: "#2a2d33" },
    mouthY: -5.9, mouthW: 1.5, mouth: { tongue: "#f06a86" },
  });
  return { root, update: (e) => void rig(e) };
}

function owl(): Avatar {
  const root = new THREE.Group();
  const h: Ellipsoid = { c: new THREE.Vector3(0, 1.8, -1.8), r: new THREE.Vector3(13.2, 13.4, 12.4) };
  const bumps: Bump[] = [
    { x: -4.8, y: 2.8, rx: 4.6, ry: 4.6, amt: -0.6 }, { x: 4.8, y: 2.8, rx: 4.6, ry: 4.6, amt: -0.6 }, // facial discs
  ];
  const map = headTexture(h, "#8a6a4a", (p) => {
    for (const s of [-1, 1]) {
      p.blob(s * 4.8, 2.8, 5.0, 5.0, "rgba(240,226,200,1)", 0.25); // facial disc
      p.blob(s * 4.8, 2.8, 5.4, 5.4, "rgba(90,60,35,0.5)", 0.15); // dark rim
    }
    // Feather chevrons on the forehead and cheeks
    for (let k = 0; k < 40; k++) {
      const x = (rand(k + 3000) - 0.5) * 22, y = 8 + rand(k + 3100) * 6;
      p.blob(x, y, 0.7, 0.3, "rgba(60,40,25,0.6)", 0.3, 0.5);
      p.blob(x + 0.5, y, 0.7, 0.3, "rgba(60,40,25,0.6)", 0.3, -0.5);
    }
  });
  const feathers = skin("#8a6a4a", { map, sheen: "#e0c8a8", bump: 0.6, grain: "fur", rough: 0.85 });
  root.add(headMesh(h, feathers, bumps));
  // Ear tufts
  for (const s of [-1, 1]) {
    const tuft = new THREE.Mesh(new THREE.ConeGeometry(2.2, 6, 24), feathers);
    tuft.position.set(s * 8.4, 13.8, -2.5);
    tuft.rotation.z = -s * 0.5;
    tuft.scale.z = 0.5;
    root.add(tuft);
  }
  const beak = new THREE.Mesh(new THREE.ConeGeometry(1.1, 2.8, 24), skin("#e5a823", { rough: 0.35, clearcoat: 0.8 }));
  place(beak, h, bumps, 0, -0.6, -0.4);
  beak.rotation.set(Math.PI * 0.62, 0, 0);
  root.add(beak);
  const rig = faceRig(root, h, bumps, {
    eyeX: 4.8, eyeY: 2.8, eyeR: 3.0, eye: { iris: "#f59e0b", irisDark: "#7c2d12", lidMat: feathers, lashes: 0 },
    mouthY: -3.8, mouthW: 1.0, mouth: { tongue: "#e8697e", teeth: false, inside: "#4a1a14" },
    brows: { mat: skin("#4a3020", { rough: 0.9 }), len: 3.0, thick: 0.5, y: 7.2, tilt: -0.2 },
  });
  return { root, update: (e) => void rig(e) };
}

export const AVATARS: Record<string, () => Avatar> = {
  sunny, leo, zoe, max, nana, vlad, zombie,
  kitty, panda, puppy, bunny, bear, lion, tiger, frog, koala, owl,
  monster, ghost, pumpkin, robot,
};
