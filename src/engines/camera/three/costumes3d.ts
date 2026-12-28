// 3D costumes on the tracked upper body.
//
// World space is the visible canvas in pixels with y up (x, -y) and z toward the camera,
// seen through an orthographic camera, so everything lines up with the video exactly.
// Each body gets a rig whose local frame is: origin between the shoulders, x along the
// shoulders (left → right), y up, z out of the chest, 1 unit = shoulder width.
// The torso is a lofted superellipse tube rebuilt each frame from the body's proportions;
// sleeves are tapered tubes along the tracked arms; accessories are real meshes on the rig.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Body, BodyPt } from "../vision";

const MAX_BODIES = 2;
const VISIBLE = 0.5;
const Z_SCALE = 0.5; // pose depth is noisy; damp it
const RING = 40; // torso vertices around
const LEVELS = 30; // torso rings top to bottom
const SUPER = 2.6; // superellipse exponent: a little boxier than an ellipse

// Texture space for torso paint: u = angle around (0 = left side, 0.25 = front centre,
// 0.5 = right side), v from local depth yd ∈ [YD0, YD1] (yd measured downward from the shoulders).
const YD0 = -0.65, YD1 = 3.1;
const TEX = 1024;

type Pt3 = THREE.Vector3;

type Frame = {
  o: Pt3;
  u: Pt3; // right
  up: Pt3;
  f: Pt3; // out of the chest
  sw: number;
  neckY: number; // yd of the collar top (negative = above the shoulders)
  hipY: number;
  arms: { s: Pt3; e: Pt3; w: Pt3; wristSeen: boolean; side: -1 | 1 }[];
};

// ------------------------------------------------------------------ body shape

type Shape = { flare: number; hem: number };

function profile(yd: number, fr: Frame, sh: Shape): { w: number; d: number } {
  const keys: [number, number, number][] = [
    [fr.neckY, 0.15, 0.13],
    [fr.neckY * 0.45, 0.3, 0.17],
    [-0.02, 0.52, 0.2],
    [0.08, 0.6, 0.24],
    [0.32, 0.57, 0.27],
    [0.64, 0.52, 0.26],
    [fr.hipY - 0.3, 0.46, 0.23],
    [fr.hipY, 0.5 + sh.flare * 0.5, 0.25],
    [fr.hipY + sh.hem, 0.53 + sh.flare, 0.26],
  ];
  if (yd <= keys[0][0]) return { w: keys[0][1], d: keys[0][2] };
  for (let i = 1; i < keys.length; i++) {
    const [y1, w1, d1] = keys[i];
    const [y0, w0, d0] = keys[i - 1];
    if (yd <= y1) {
      const t = (yd - y0) / Math.max(1e-6, y1 - y0);
      const s = 0.5 - 0.5 * Math.cos(Math.PI * t);
      return { w: w0 + (w1 - w0) * s, d: d0 + (d1 - d0) * s };
    }
  }
  const k = keys[keys.length - 1];
  return { w: k[1], d: k[2] };
}

const spow = (v: number, p: number) => Math.sign(v) * Math.abs(v) ** p;

/** Point on the torso surface in rig space; xn ∈ [-1, 1] across the front, `out` lifts it off the surface. */
function onFront(fr: Frame, sh: Shape, yd: number, xn: number, out = 0): THREE.Vector3 {
  const { w, d } = profile(yd, fr, sh);
  const z = d * Math.pow(Math.max(0, 1 - Math.abs(xn) ** SUPER), 1 / SUPER);
  return new THREE.Vector3(xn * w, -yd, z + out);
}

// ------------------------------------------------------------------ textures

function canvasTex(w: number, h: number, draw: (x: CanvasRenderingContext2D) => void, color = true, repeat?: [number, number]) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  return t;
}

/** Map front-normalised torso coordinates to torso-texture pixels. */
const TX = (xn: number) => (Math.acos(Math.max(-1, Math.min(1, -xn))) / (2 * Math.PI)) * TEX;
const TY = (yd: number) => ((yd - YD0) / (YD1 - YD0)) * TEX;

function poly(x: CanvasRenderingContext2D, pts: [number, number][], fill: string | CanvasGradient) {
  x.beginPath();
  pts.forEach(([xn, yd], k) => (k ? x.lineTo(TX(xn), TY(yd)) : x.moveTo(TX(xn), TY(yd))));
  x.closePath();
  x.fillStyle = fill;
  x.fill();
}

function noise(x: CanvasRenderingContext2D, w: number, h: number, n: number, light: string, dark: string) {
  for (let k = 0; k < n; k++) {
    x.fillStyle = Math.random() < 0.5 ? light : dark;
    x.fillRect(Math.random() * w, Math.random() * h, 2, 2);
  }
}

const fabric = (o: THREE.MeshPhysicalMaterialParameters) =>
  new THREE.MeshPhysicalMaterial({ roughness: 0.8, sheen: 0.6, sheenRoughness: 0.5, ...o });
const metal = (color: THREE.ColorRepresentation, roughness = 0.25) => new THREE.MeshStandardMaterial({ color, metalness: 1, roughness });

// ------------------------------------------------------------------ costume definitions

type CostumeDef = {
  shape: Shape;
  torso: () => THREE.Material;
  sleeve: () => THREE.Material;
  sleeveR?: [number, number]; // upper arm, forearm radius (× shoulder width)
  cuff?: () => THREE.Material;
  /** Accessories added to the rig once; `update` repositions them each frame. */
  build?: (rig: THREE.Group) => void;
  update?: (rig: THREE.Group, fr: Frame, sh: Shape, t: number) => void;
};

const named = (rig: THREE.Group, n: string) => rig.getObjectByName(n)!;

const tuxedo: CostumeDef = {
  shape: { flare: 0, hem: 0.45 },
  torso: () => {
    const map = canvasTex(TEX, TEX, (x) => {
      x.fillStyle = "#16161c";
      x.fillRect(0, 0, TEX, TEX);
      noise(x, TEX, TEX, 20000, "rgba(255,255,255,0.03)", "rgba(0,0,0,0.15)");
      // Satin lapels
      const sat = x.createLinearGradient(TX(-0.5), 0, TX(0.5), 0);
      sat.addColorStop(0, "#050507"); sat.addColorStop(0.5, "#3a3a48"); sat.addColorStop(1, "#050507");
      poly(x, [[-0.55, -0.35], [-0.72, 0.1], [-0.5, 0.2], [-0.04, 0.95], [-0.3, -0.35]], sat);
      poly(x, [[0.55, -0.35], [0.72, 0.1], [0.5, 0.2], [0.04, 0.95], [0.3, -0.35]], sat);
      // Shirt
      poly(x, [[-0.5, -0.7], [0.5, -0.7], [0.3, -0.35], [0, 0.95], [-0.3, -0.35]], "#f4f6f8");
      x.strokeStyle = "rgba(100,116,139,0.35)";
      x.lineWidth = 2;
      for (const xn of [-0.12, 0.12]) { x.beginPath(); x.moveTo(TX(xn), TY(-0.2)); x.lineTo(TX(xn * 0.4), TY(0.8)); x.stroke(); }
      // Pocket welt
      x.fillStyle = "#0a0a0d";
      x.fillRect(TX(-0.75), TY(0.4), TX(-0.4) - TX(-0.75), 5);
    });
    return fabric({ color: "#ffffff", map, sheenColor: new THREE.Color("#4b5563") });
  },
  sleeve: () => fabric({ color: "#18181e", sheenColor: new THREE.Color("#4b5563") }),
  cuff: () => fabric({ color: "#f4f6f8", sheen: 0.2 }),
  build: (rig) => {
    const satin = new THREE.MeshPhysicalMaterial({ color: "#0b0b0e", roughness: 0.35, clearcoat: 0.6, sheen: 1, sheenColor: new THREE.Color("#6b7280") });
    const bow = new THREE.Group();
    bow.name = "bow";
    for (const s of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.14, 24), satin);
      wing.rotation.z = (s * Math.PI) / 2;
      wing.position.x = -s * 0.07;
      wing.scale.set(1, 1, 0.45);
      bow.add(wing);
    }
    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.032, 16, 12), satin);
    knot.scale.set(1, 1.15, 0.8);
    bow.add(knot);
    const studs = new THREE.Group();
    studs.name = "studs";
    for (let k = 0; k < 3; k++) studs.add(new THREE.Mesh(new THREE.SphereGeometry(0.016, 12, 8), new THREE.MeshPhysicalMaterial({ color: "#111", roughness: 0.2, clearcoat: 1 })));
    const square = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.08, 3), fabric({ color: "#f8fafc", sheen: 0.3 }));
    square.name = "square";
    square.scale.set(1.3, 1, 0.35);
    const button = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.012, 20), satin);
    button.name = "button";
    button.rotation.x = Math.PI / 2;
    rig.add(bow, studs, square, button);
  },
  update: (rig, fr, sh) => {
    named(rig, "bow").position.copy(onFront(fr, sh, fr.neckY + 0.1, 0, 0.03));
    named(rig, "studs").children.forEach((m, k) => m.position.copy(onFront(fr, sh, 0.22 + k * 0.2, 0, 0.005)));
    named(rig, "square").position.copy(onFront(fr, sh, 0.36, -0.62, 0.01));
    named(rig, "button").position.copy(onFront(fr, sh, 0.98, 0.04, 0.01));
  },
};

const hero: CostumeDef = {
  shape: { flare: 0, hem: 0.45 },
  torso: () => {
    const map = canvasTex(TEX, TEX, (x) => {
      const g = x.createLinearGradient(0, 0, TEX, 0);
      g.addColorStop(0, "#065f56"); g.addColorStop(0.25, "#14b8a6"); g.addColorStop(0.5, "#065f56"); g.addColorStop(1, "#064e3b");
      x.fillStyle = g;
      x.fillRect(0, 0, TEX, TEX);
      // Gold side panels
      x.fillStyle = "#0f766e";
      for (const xn of [-0.95, 0.95]) { x.fillRect(TX(xn) - 14, 0, 28, TEX); }
    });
    // Muscle relief as a bump map
    const bump = canvasTex(TEX, TEX, (x) => {
      x.fillStyle = "#808080";
      x.fillRect(0, 0, TEX, TEX);
      x.filter = "blur(10px)";
      x.fillStyle = "#b0b0b0";
      for (const xn of [-0.4, 0.4]) { x.beginPath(); x.ellipse(TX(xn), TY(0.32), 70, 50, 0, 0, Math.PI * 2); x.fill(); }
      for (let r = 0; r < 3; r++) for (const xn of [-0.17, 0.17]) { x.beginPath(); x.ellipse(TX(xn), TY(0.72 + r * 0.18), 34, 26, 0, 0, Math.PI * 2); x.fill(); }
    }, false);
    return new THREE.MeshPhysicalMaterial({ color: "#ffffff", map, bumpMap: bump, bumpScale: 6, roughness: 0.35, clearcoat: 0.5, clearcoatRoughness: 0.3, sheen: 0.4, sheenColor: new THREE.Color("#5eead4") });
  },
  sleeve: () => new THREE.MeshPhysicalMaterial({ color: "#0f9488", roughness: 0.35, clearcoat: 0.5, clearcoatRoughness: 0.3 }),
  cuff: () => metal("#f59e0b", 0.3),
  build: (rig) => {
    const shape = new THREE.Shape([new THREE.Vector2(0, 0.2), new THREE.Vector2(0.2, 0), new THREE.Vector2(0, -0.2), new THREE.Vector2(-0.2, 0)]);
    const emblem = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.025, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 3 }), metal("#f59e0b", 0.3));
    emblem.name = "emblem";
    const bolt = new THREE.Shape([
      new THREE.Vector2(0.04, 0.15), new THREE.Vector2(-0.07, -0.02), new THREE.Vector2(0, -0.02),
      new THREE.Vector2(-0.04, -0.15), new THREE.Vector2(0.08, 0.03), new THREE.Vector2(0.01, 0.03),
    ]);
    const boltMesh = new THREE.Mesh(new THREE.ExtrudeGeometry(bolt, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2 }), new THREE.MeshPhysicalMaterial({ color: "#dc2626", roughness: 0.3, clearcoat: 1 }));
    boltMesh.position.z = 0.03;
    emblem.add(boltMesh);
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 64, 1, true), metal("#d97706", 0.35));
    belt.name = "belt";
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.13, 0.04), metal("#fbbf24", 0.2));
    buckle.name = "buckle";
    // Cape: cloth hanging from the shoulders behind the back
    const capeMat = new THREE.MeshPhysicalMaterial({ color: "#b91c1c", roughness: 0.6, sheen: 1, sheenColor: new THREE.Color("#fca5a5"), side: THREE.DoubleSide });
    const cape = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 3, 12, 24), capeMat);
    cape.name = "cape";
    cape.userData.base = (cape.geometry.getAttribute("position").array as Float32Array).slice();
    const collar = new THREE.Group();
    collar.name = "collar";
    for (const s of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.28, 3), capeMat);
      wing.position.set(s * 0.3, 0.02, -0.12);
      wing.rotation.set(-0.3, 0, -s * 0.6);
      collar.add(wing);
    }
    rig.add(emblem, belt, buckle, cape, collar);
  },
  update: (rig, fr, sh, t) => {
    const e = named(rig, "emblem");
    e.position.copy(onFront(fr, sh, 0.34, 0, 0.0));
    const by = fr.hipY - 0.08;
    const p = profile(by, fr, sh);
    const belt = named(rig, "belt");
    belt.position.set(0, -by, 0);
    belt.scale.set(p.w * 1.03, 0.09, p.d * 1.12);
    named(rig, "buckle").position.copy(onFront(fr, sh, by, 0, 0.035));
    const cape = named(rig, "cape") as THREE.Mesh;
    const pos = cape.geometry.getAttribute("position") as THREE.BufferAttribute;
    const base = cape.userData.base as Float32Array;
    const len = fr.hipY + 1.4;
    for (let i = 0; i < pos.count; i++) {
      const bx = base[i * 3], by0 = base[i * 3 + 1];
      const v = (1.5 - by0) / 3; // 0 top … 1 bottom
      const spread = 1 + v * 0.35;
      pos.setXYZ(i, bx * spread, 0.02 - v * len, -0.3 - v * 0.15 + Math.sin(t * 2.2 + v * 6 + bx * 2) * 0.05 * v);
    }
    pos.needsUpdate = true;
    cape.geometry.computeVertexNormals();
  },
};

const spacesuit: CostumeDef = {
  shape: { flare: 0.04, hem: 0.45 },
  torso: () => {
    const seams = (x: CanvasRenderingContext2D, base: string, line: string) => {
      x.fillStyle = base;
      x.fillRect(0, 0, TEX, TEX);
      x.strokeStyle = line;
      x.lineWidth = 4;
      for (const xn of [-0.55, 0.55]) { x.beginPath(); x.moveTo(TX(xn), 0); x.lineTo(TX(xn * 0.9), TEX); x.stroke(); }
      for (const yd of [0.12, 0.95, 1.4]) { x.beginPath(); x.moveTo(0, TY(yd)); x.lineTo(TEX, TY(yd)); x.stroke(); }
    };
    const map = canvasTex(TEX, TEX, (x) => {
      seams(x, "#eef0f3", "#a5adba");
      noise(x, TEX, TEX, 15000, "rgba(255,255,255,0.25)", "rgba(100,110,125,0.12)");
      // Mission patch
      x.fillStyle = "#1e3a8a";
      x.beginPath(); x.arc(TX(-0.6), TY(0.25), 26, 0, Math.PI * 2); x.fill();
      x.strokeStyle = "#f8fafc"; x.lineWidth = 4; x.stroke();
      x.fillStyle = "#fde047";
      x.beginPath();
      for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + (k * Math.PI) / 5, r = k % 2 ? 6 : 14; x.lineTo(TX(-0.6) + Math.cos(a) * r, TY(0.25) + Math.sin(a) * r); }
      x.fill();
    });
    const bump = canvasTex(TEX, TEX, (x) => {
      seams(x, "#808080", "#303030");
      // Quilted padding
      x.filter = "blur(8px)";
      for (let r = 0; r < 12; r++) for (let c = 0; c < 16; c++) { x.fillStyle = "rgba(255,255,255,0.18)"; x.beginPath(); x.arc(c * 64 + 32, r * 90 + 40, 22, 0, Math.PI * 2); x.fill(); }
    }, false);
    return fabric({ color: "#ffffff", map, bumpMap: bump, bumpScale: 5, roughness: 0.75, sheenColor: new THREE.Color("#ffffff") });
  },
  sleeve: () => {
    const ribs = canvasTex(64, 256, (x) => {
      x.fillStyle = "#808080";
      x.fillRect(0, 0, 64, 256);
      for (let y = 0; y < 256; y += 32) {
        const g = x.createLinearGradient(0, y, 0, y + 32);
        g.addColorStop(0, "#303030"); g.addColorStop(0.5, "#d0d0d0"); g.addColorStop(1, "#303030");
        x.fillStyle = g;
        x.fillRect(0, y, 64, 32);
      }
    }, false, [1, 3]);
    return fabric({ color: "#eef0f3", bumpMap: ribs, bumpScale: 6, roughness: 0.75 });
  },
  cuff: () => new THREE.MeshPhysicalMaterial({ color: "#1d4ed8", metalness: 0.5, roughness: 0.3, clearcoat: 1 }),
  sleeveR: [0.2, 0.17],
  build: (rig) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.17, 20, 64), metal("#cbd5e1", 0.2));
    ring.name = "ring";
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(1, 0.1, 16, 64), new THREE.MeshPhysicalMaterial({ color: "#1e40af", metalness: 0.6, roughness: 0.25, clearcoat: 1 }));
    ring2.name = "ring2";
    const box = new THREE.Group();
    box.name = "box";
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.26, 0.1), new THREE.MeshPhysicalMaterial({ color: "#cbd5e1", roughness: 0.4, clearcoat: 0.6 }));
    box.add(body);
    const colors = ["#ef4444", "#22c55e", "#eab308", "#3b82f6"];
    colors.forEach((col, k) => {
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.022, 16, 12), new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 2 }));
      l.position.set(-0.13 + k * 0.087, 0.06, 0.05);
      l.name = `light${k}`;
      box.add(l);
    });
    for (let k = 0; k < 3; k++) {
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.016, 0.01), new THREE.MeshStandardMaterial({ color: "#334155" }));
      slot.position.set(0, -0.02 - k * 0.035, 0.052);
      box.add(slot);
    }
    const hoses = new THREE.Group();
    hoses.name = "hoses";
    rig.add(ring, ring2, box, hoses);
  },
  update: (rig, fr, sh, t) => {
    const ny = fr.neckY + 0.04;
    const p = profile(ny + 0.05, fr, sh);
    for (const [n, k] of [["ring", 1.25], ["ring2", 1.3]] as const) {
      const r = named(rig, n);
      r.position.set(0, -ny - (n === "ring2" ? 0.05 : 0), 0);
      r.rotation.x = Math.PI / 2;
      r.scale.set(p.w * k * 1.4, p.d * k * 1.6, n === "ring2" ? 0.35 : 0.5);
    }
    const box = named(rig, "box");
    box.position.copy(onFront(fr, sh, 0.5, 0, 0.055));
    for (let k = 0; k < 4; k++) {
      const l = box.getObjectByName(`light${k}`) as THREE.Mesh;
      (l.material as THREE.MeshStandardMaterial).emissiveIntensity = Math.sin(t * 3 + k * 1.7) > -0.2 ? 2.2 : 0.1;
    }
    // Hoses: rebuilt rarely (only when the body proportions move noticeably)
    const hoses = named(rig, "hoses") as THREE.Group;
    const key = `${fr.hipY.toFixed(1)}`;
    if (hoses.userData.key !== key) {
      hoses.userData.key = key;
      hoses.children.forEach((c) => {
        const m = c as THREE.Mesh;
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      });
      hoses.clear();
      for (const [s, col] of [[-1, "#1e40af"], [1, "#dc2626"]] as const) {
        const curve = new THREE.CatmullRomCurve3([
          onFront(fr, sh, 0.56, s * 0.3, 0.06),
          onFront(fr, sh, 0.7, s * 0.6, 0.05),
          onFront(fr, sh, 0.95, s * 0.85, 0.03),
        ]);
        hoses.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.022, 10), new THREE.MeshPhysicalMaterial({ color: col, roughness: 0.35, clearcoat: 0.8 })));
      }
    }
  },
};

const knight: CostumeDef = {
  shape: { flare: 0.06, hem: 0.6 },
  torso: () => {
    const map = canvasTex(TEX, TEX, (x) => {
      // Chainmail everywhere, a blue tabard with a gold cross below the breastplate
      x.fillStyle = "#4b5563";
      x.fillRect(0, 0, TEX, TEX);
      x.strokeStyle = "#cbd5e1";
      x.lineWidth = 1.6;
      for (let yy = 0; yy < TEX; yy += 8) for (let xx = (yy / 8) % 2 ? 0 : 5; xx < TEX; xx += 10) { x.beginPath(); x.arc(xx, yy, 4, 0, Math.PI * 2); x.stroke(); }
      poly(x, [[-0.7, 0.5], [0.7, 0.5], [0.75, 3], [-0.75, 3]], "#1d4ed8");
      x.fillStyle = "#facc15";
      x.fillRect(TX(-0.07), TY(0.5), TX(0.07) - TX(-0.07), TY(3) - TY(0.5));
      x.fillRect(TX(-0.5), TY(1.05), TX(0.5) - TX(-0.5), 26);
    });
    return new THREE.MeshStandardMaterial({ color: "#ffffff", map, roughness: 0.55, metalness: 0.35 });
  },
  sleeve: () => {
    const mail = canvasTex(64, 64, (x) => {
      x.fillStyle = "#4b5563"; x.fillRect(0, 0, 64, 64);
      x.strokeStyle = "#e2e8f0"; x.lineWidth = 1.5;
      for (let yy = 0; yy <= 64; yy += 8) for (let xx = (yy / 8) % 2 ? 0 : 5; xx <= 64; xx += 10) { x.beginPath(); x.arc(xx, yy, 4, 0, Math.PI * 2); x.stroke(); }
    }, true, [4, 6]);
    return new THREE.MeshStandardMaterial({ color: "#ffffff", map: mail, roughness: 0.5, metalness: 0.6 });
  },
  build: (rig) => {
    const steel = new THREE.MeshStandardMaterial({ color: "#dfe4ea", metalness: 1, roughness: 0.22 });
    const plate = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32, 0, Math.PI, 0, Math.PI), steel);
    plate.name = "plate";
    const ridge = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 8), steel);
    ridge.name = "ridge";
    const gorget = new THREE.Mesh(new THREE.TorusGeometry(1, 0.22, 16, 48), steel);
    gorget.name = "gorget";
    const pauldrons = new THREE.Group();
    pauldrons.name = "pauldrons";
    for (const s of [-1, 1]) {
      for (let k = 0; k < 3; k++) {
        const cap = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), steel);
        cap.scale.set(0.24 - k * 0.02, 0.17, 0.26 - k * 0.02);
        cap.position.set(s * (0.56 + k * 0.03), 0.04 - k * 0.1, 0);
        cap.rotation.z = -s * 0.45;
        pauldrons.add(cap);
      }
    }
    const belt = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 64, 1, true), new THREE.MeshStandardMaterial({ color: "#3f2a14", roughness: 0.7 }));
    belt.name = "belt";
    rig.add(plate, ridge, gorget, pauldrons, belt);
  },
  update: (rig, fr, sh) => {
    const p = profile(0.4, fr, sh);
    const plate = named(rig, "plate");
    plate.position.set(0, -0.42, 0.02);
    plate.scale.set(p.w * 0.95, 0.48, p.d * 1.25);
    const ridge = named(rig, "ridge");
    ridge.position.set(0, -0.42, p.d * 1.25 + 0.02);
    ridge.scale.set(1, 0.8, 1);
    const g = named(rig, "gorget");
    const pn = profile(fr.neckY + 0.06, fr, sh);
    g.position.set(0, -(fr.neckY + 0.06), 0);
    g.rotation.x = Math.PI / 2;
    g.scale.set(pn.w * 1.5, pn.d * 1.7, 0.45);
    const by = fr.hipY - 0.03;
    const pb = profile(by, fr, sh);
    const belt = named(rig, "belt");
    belt.position.set(0, -by, 0);
    belt.scale.set(pb.w * 1.04, 0.08, pb.d * 1.12);
  },
};

const royal: CostumeDef = {
  shape: { flare: 0.25, hem: 0.9 },
  torso: () => {
    const map = canvasTex(TEX, TEX, (x) => {
      const g = x.createLinearGradient(0, 0, TEX, 0);
      g.addColorStop(0, "#3b0f80"); g.addColorStop(0.25, "#6d28d9"); g.addColorStop(0.5, "#3b0f80"); g.addColorStop(1, "#2e1065");
      x.fillStyle = g;
      x.fillRect(0, 0, TEX, TEX);
      noise(x, TEX, TEX, 20000, "rgba(255,255,255,0.04)", "rgba(0,0,0,0.12)");
      // Gold-trimmed front opening
      for (const s of [-1, 1]) poly(x, [[s * 0.06, 0.2], [s * 0.16, 0.2], [s * 0.26, 3], [s * 0.14, 3]], "#fbbf24");
    });
    return fabric({ color: "#ffffff", map, sheen: 1, sheenRoughness: 0.35, sheenColor: new THREE.Color("#c4b5fd"), roughness: 0.7 });
  },
  sleeve: () => fabric({ color: "#5b21b6", sheen: 1, sheenRoughness: 0.35, sheenColor: new THREE.Color("#c4b5fd") }),
  sleeveR: [0.21, 0.2],
  cuff: () => fabric({ color: "#f5f5f4", sheen: 1, sheenColor: new THREE.Color("#ffffff"), roughness: 0.95 }),
  build: (rig) => {
    const ermine = canvasTex(512, 128, (x) => {
      x.fillStyle = "#f5f5f4"; x.fillRect(0, 0, 512, 128);
      noise(x, 512, 128, 6000, "rgba(255,255,255,0.6)", "rgba(180,180,175,0.35)");
      x.fillStyle = "#111";
      for (let k = 0; k < 24; k++) { const px = (k * 512) / 24 + 8, py = k % 2 ? 40 : 90; x.beginPath(); x.moveTo(px, py - 12); x.lineTo(px + 5, py + 10); x.lineTo(px - 5, py + 10); x.closePath(); x.fill(); }
    });
    const fur = new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: ermine, roughness: 0.95, sheen: 1, sheenColor: new THREE.Color("#ffffff") });
    const collar = new THREE.Mesh(new THREE.TorusGeometry(1, 0.32, 24, 80), fur);
    collar.name = "collar";
    const gold = metal("#f2b33d", 0.25);
    const chain = new THREE.Group();
    chain.name = "chain";
    const medal = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.025, 40), gold);
    medal.name = "medal";
    medal.rotation.x = Math.PI / 2;
    const gem = new THREE.Mesh(new THREE.IcosahedronGeometry(0.04, 1), new THREE.MeshPhysicalMaterial({ color: "#dc2626", roughness: 0.05, clearcoat: 1, flatShading: true }));
    gem.position.y = 0.02;
    gem.rotation.x = -Math.PI / 2;
    medal.add(gem);
    rig.add(collar, chain, medal);
    rig.userData.gold = gold;
  },
  update: (rig, fr, sh) => {
    const c = named(rig, "collar");
    const p = profile(0.02, fr, sh);
    c.position.set(0, -0.02, -0.02);
    c.rotation.x = Math.PI / 2;
    c.scale.set(p.w * 0.95, p.d * 1.15, 0.55);
    const chain = named(rig, "chain") as THREE.Group;
    const key = `${fr.neckY.toFixed(2)}`;
    if (chain.userData.key !== key) {
      chain.userData.key = key;
      chain.children.forEach((m) => (m as THREE.Mesh).geometry.dispose());
      chain.clear();
      const pts = [-0.55, -0.35, 0, 0.35, 0.55].map((xn) => onFront(fr, sh, 0.25 + (1 - Math.abs(xn) / 0.55) * 0.35, xn, 0.03));
      chain.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 0.014, 8), rig.userData.gold as THREE.Material));
    }
    named(rig, "medal").position.copy(onFront(fr, sh, 0.68, 0, 0.04));
  },
};

const DEFS: Record<string, CostumeDef> = { tuxedo, hero, spacesuit, knight, royal };

// ------------------------------------------------------------------ geometry

/** Torso tube with fixed topology; positions and UVs filled each frame. */
function torsoGeometry() {
  const g = new THREE.BufferGeometry();
  const n = (RING + 1) * LEVELS;
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(n * 2), 2).setUsage(THREE.DynamicDrawUsage));
  const idx: number[] = [];
  for (let l = 0; l < LEVELS - 1; l++) {
    for (let k = 0; k < RING; k++) {
      const a = l * (RING + 1) + k, b = a + 1, c = a + RING + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  g.setIndex(idx);
  return g;
}

function fillTorso(g: THREE.BufferGeometry, fr: Frame, sh: Shape) {
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  const top = fr.neckY, bottom = fr.hipY + sh.hem;
  for (let l = 0; l < LEVELS; l++) {
    const yd = top + ((bottom - top) * l) / (LEVELS - 1);
    const { w, d } = profile(yd, fr, sh);
    for (let k = 0; k <= RING; k++) {
      const th = (k / RING) * Math.PI * 2;
      const i = l * (RING + 1) + k;
      pos.setXYZ(i, -w * spow(Math.cos(th), 2 / SUPER), -yd, d * spow(Math.sin(th), 2 / SUPER));
      uv.setXY(i, k / RING, 1 - (yd - YD0) / (YD1 - YD0));
    }
  }
  pos.needsUpdate = true;
  uv.needsUpdate = true;
  g.computeVertexNormals();
}

// ------------------------------------------------------------------ frame

const V = (p: BodyPt) => new THREE.Vector3(p.x, -p.y, -p.z * Z_SCALE);

function frameOf(b: Body): Frame | null {
  if (b.shoulderL.v < VISIBLE || b.shoulderR.v < VISIBLE) return null;
  const L = V(b.shoulderL), R = V(b.shoulderR);
  const sw = L.distanceTo(R);
  if (sw < 20) return null;
  const o = L.clone().add(R).multiplyScalar(0.5);
  const u = R.clone().sub(L).normalize();
  const hipsSeen = b.hipL.v > VISIBLE && b.hipR.v > VISIBLE;
  const dv = hipsSeen ? V(b.hipL).add(V(b.hipR)).multiplyScalar(0.5).sub(o) : new THREE.Vector3(0, -1, 0);
  const d = dv.clone().sub(u.clone().multiplyScalar(dv.dot(u))).normalize();
  const up = d.clone().negate();
  const f = new THREE.Vector3().crossVectors(u, up).normalize();
  const hipY = hipsSeen ? Math.max(1.1, dv.dot(d) / sw) : 1.55;

  let neckY = -0.25;
  if (b.mouth.v > VISIBLE && b.nose.v > VISIBLE) {
    const m = V(b.mouth).sub(o).dot(d) / sw, n = V(b.nose).sub(o).dot(d) / sw;
    const chin = m + (m - n) * 1.1;
    neckY = Math.max(-0.6, Math.min(-0.1, chin * 0.62));
  }

  const arm = (s: BodyPt, e: BodyPt, w: BodyPt, side: -1 | 1) => {
    const S = V(s);
    const relaxed = (p: THREE.Vector3, k: number, out: number) => p.clone().addScaledVector(d, k * sw).addScaledVector(u, side * out * sw);
    const E = e.v > VISIBLE ? V(e) : relaxed(S, 0.95, 0.1);
    let W: THREE.Vector3;
    if (w.v > VISIBLE && e.v > VISIBLE) W = V(w);
    else if (e.v > VISIBLE) W = E.clone().add(E.clone().sub(S).normalize().multiplyScalar(0.85 * sw));
    else W = relaxed(E, 0.9, 0.04);
    return { s: S, e: E, w: W, wristSeen: w.v > VISIBLE, side };
  };
  return {
    o, u, up, f, sw, neckY, hipY,
    arms: [arm(b.shoulderL, b.elbowL, b.wristL, -1), arm(b.shoulderR, b.elbowR, b.wristR, 1)],
  };
}

function smooth(a: Body | undefined, b: Body): Body {
  if (!a) return b;
  const out = {} as Body;
  for (const k of Object.keys(b) as (keyof Body)[]) {
    const p = a[k], q = b[k];
    const s = Math.hypot(p.x - q.x, p.y - q.y) > 80 ? 1 : 0.55; // follow big moves at once, steady small jitter
    out[k] = { x: p.x + (q.x - p.x) * s, y: p.y + (q.y - p.y) * s, z: p.z + (q.z - p.z) * s * 0.6, v: q.v };
  }
  return out;
}

// ------------------------------------------------------------------ layer

type Rig = {
  root: THREE.Group; // world-space container
  rig: THREE.Group; // body-local frame
  torso: THREE.Mesh;
  arms: THREE.Mesh[]; // upper L, fore L, upper R, fore R
  joints: THREE.Mesh[]; // shoulder L, elbow L, shoulder R, elbow R
  cuffs: THREE.Mesh[];
};

const UP = new THREE.Vector3(0, 1, 0);

export class CostumeLayer3D {
  readonly canvas = document.createElement("canvas");
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(0, 1, 0, -1, -10000, 10000);
  private hemi = new THREE.HemisphereLight(0xffffff, 0x8888aa, 1);
  private key = new THREE.DirectionalLight(0xffffff, 1.6);
  private rigs: Rig[] = [];
  private id = "";
  private def: CostumeDef | null = null;
  private materials: THREE.Material[] = [];
  private prev: Body[] = [];
  private probe = document.createElement("canvas");
  private probeCtx: CanvasRenderingContext2D;
  private frameNo = 0;

  constructor() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.key.position.set(0.3, 1, 1.4);
    this.scene.add(this.hemi, this.key);
    this.camera.position.set(0, 0, 5000);
    this.probe.width = this.probe.height = 12;
    this.probeCtx = this.probe.getContext("2d", { willReadFrequently: true })!;
  }

  private dispose3(o: THREE.Object3D) {
    o.traverse((n) => (n as THREE.Mesh).geometry?.dispose());
  }

  private clearRigs() {
    for (const r of this.rigs) {
      this.scene.remove(r.root);
      this.dispose3(r.root);
    }
    this.rigs = [];
    for (const m of this.materials) {
      for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
      m.dispose();
    }
    this.materials = [];
  }

  setCostume(id: string) {
    if (id === this.id) return;
    this.id = id;
    this.clearRigs();
    this.def = DEFS[id] ?? null;
    if (!this.def) return;
    const def = this.def;
    const torsoMat = def.torso();
    const sleeveMat = def.sleeve();
    const cuffMat = def.cuff?.() ?? null;
    this.materials.push(torsoMat, sleeveMat, ...(cuffMat ? [cuffMat] : []));
    const tube = new THREE.CylinderGeometry(0.88, 1, 1, 28, 1, true);
    const ball = new THREE.SphereGeometry(1, 24, 16);
    const cuffGeo = new THREE.CylinderGeometry(1, 1, 1, 28, 1, true);
    for (let i = 0; i < MAX_BODIES; i++) {
      const root = new THREE.Group();
      const rig = new THREE.Group();
      rig.matrixAutoUpdate = false;
      const torso = new THREE.Mesh(torsoGeometry(), torsoMat);
      torso.frustumCulled = false;
      rig.add(torso);
      def.build?.(rig);
      rig.traverse((n) => {
        const m = (n as THREE.Mesh).material as THREE.Material | undefined;
        if (m && !this.materials.includes(m)) this.materials.push(m);
      });
      const arms = [0, 1, 2, 3].map(() => new THREE.Mesh(tube, sleeveMat));
      const joints = [0, 1, 2, 3].map(() => new THREE.Mesh(ball, sleeveMat));
      const cuffs = cuffMat ? [0, 1].map(() => new THREE.Mesh(cuffGeo, cuffMat)) : [];
      root.add(rig, ...arms, ...joints, ...cuffs);
      root.visible = false;
      this.scene.add(root);
      this.rigs.push({ root, rig, torso, arms, joints, cuffs });
    }
  }

  private segment(m: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3, r: number) {
    const dir = b.clone().sub(a);
    const len = dir.length();
    m.position.copy(a).addScaledVector(dir, 0.5);
    m.quaternion.setFromUnitVectors(UP, dir.normalize());
    m.scale.set(r, len, r);
  }

  private light(video: HTMLVideoElement) {
    if (this.frameNo++ % 8 !== 0) return;
    this.probeCtx.drawImage(video, 0, 0, 12, 12);
    const d = this.probeCtx.getImageData(0, 0, 12, 12).data;
    let l = 0;
    for (let i = 0; i < d.length; i += 4) l += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    l /= (d.length / 4) * 255;
    const k = 0.55 + l * 1.3;
    this.hemi.intensity = 0.5 + k * 0.6;
    this.key.intensity = 0.6 + k * 1.1;
    this.scene.environmentIntensity = 0.45 + l * 1.1;
  }

  /** Draw the costume on each tracked body into `canvas` (W×H). Returns false when nothing was drawn. */
  render(bodies: Body[], video: HTMLVideoElement, W: number, H: number, t: number): boolean {
    if (!this.def) return false;
    if (this.canvas.width !== W || this.canvas.height !== H) this.renderer.setSize(W, H, false);
    Object.assign(this.camera, { left: 0, right: W, top: 0, bottom: -H });
    this.camera.updateProjectionMatrix();
    this.light(video);

    const smoothed = bodies.slice(0, MAX_BODIES).map((b, i) => smooth(this.prev[i], b));
    this.prev = smoothed;
    const def = this.def;
    const [rUpper, rFore] = def.sleeveR ?? [0.17, 0.14];
    let drew = false;
    this.rigs.forEach((R, i) => {
      const b = smoothed[i];
      const fr = b ? frameOf(b) : null;
      R.root.visible = !!fr;
      if (!fr) return;
      drew = true;
      const s = fr.sw;
      R.rig.matrix.makeBasis(fr.u.clone().multiplyScalar(s), fr.up.clone().multiplyScalar(s), fr.f.clone().multiplyScalar(s)).setPosition(fr.o);
      R.rig.matrixWorldNeedsUpdate = true;
      fillTorso(R.torso.geometry, fr, def.shape);
      def.update?.(R.rig, fr, def.shape, t);
      fr.arms.forEach((a, k) => {
        // Sleeve ends just short of the wrist so the hand stays free.
        const end = a.e.clone().lerp(a.w, 0.88);
        // Start the upper arm slightly inside the torso so the seam is hidden.
        const start = a.s.clone().addScaledVector(fr.u, -a.side * 0.06 * s);
        this.segment(R.arms[k * 2], start, a.e, rUpper * s);
        this.segment(R.arms[k * 2 + 1], a.e, end, rFore * s);
        R.joints[k * 2].position.copy(a.s);
        R.joints[k * 2].scale.setScalar(rUpper * s * 1.02);
        R.joints[k * 2 + 1].position.copy(a.e);
        R.joints[k * 2 + 1].scale.setScalar(Math.max(rUpper * 0.9, rFore) * s);
        const cuff = R.cuffs[k];
        if (cuff) {
          cuff.visible = a.wristSeen;
          const c0 = a.e.clone().lerp(a.w, 0.76);
          this.segment(cuff, c0, end, rFore * s * 1.08);
        }
      });
    });
    this.renderer.render(this.scene, this.camera);
    return drew;
  }

  dispose() {
    this.clearRigs();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
