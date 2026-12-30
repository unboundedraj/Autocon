// Animated character heads in the spirit of Memoji / Animoji: a stylised 3D head locked to
// your head pose that blinks, looks around, raises its brows, smiles and opens its mouth with you.
//
// Canonical face space (cm, +y up, +z toward the camera, +x = the subject's left):
// nose tip ≈ (0, -1.1, 7.5), forehead ≈ (0, 8.3, 4.5), chin ≈ (0, -9.4, 4.3), face sides ≈ (±7.7, 0.7, -2.4).
// Every head is a closed shape that encloses all of those, so the real face is never visible.
import * as THREE from "three";
import type { Expression } from "../vision";
import { fox } from "./fox";
import { PEOPLE } from "./people";
import { robot } from "./robot";

export type AvatarContext = {
  /** The tracked head in camera space. */
  head: THREE.Matrix4;
  /** Raw blendshape scores under their ARKit names. */
  shapes: ReadonlyMap<string, number>;
  /** Direction toward the key light, in camera space. */
  light: THREE.Vector3;
  lightColor: THREE.Color;
  keyPower: number;
  /** Brightness of the surrounding studio. */
  ambient: number;
};
export type Avatar = {
  root: THREE.Object3D;
  update: (e: Expression, t: number, ctx: AvatarContext) => void;
  /** False while a model is loading: nothing is drawn, so the privacy shield stays up. */
  ready?: boolean;
  settled?: Promise<void>;
  /** 0 (low) to 2 (high). */
  setDetail?: (level: 0 | 1 | 2) => void;
};

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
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
/** Head mesh: an ellipsoid, reshaped by `deform`. */
function headMesh(h: Ellipsoid, mat: THREE.Material, deform?: (p: THREE.Vector3) => void, seg = 160) {
  const g = new THREE.SphereGeometry(1, seg, Math.round(seg * 0.75));
  const pos = g.getAttribute("position");
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.set(pos.getX(i), pos.getY(i), pos.getZ(i));
    p.multiply(h.r).add(h.c);
    deform?.(p);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}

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
  root.add(headMesh(h, mat, (p) => {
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
  const glow = new THREE.MeshStandardMaterial({ color: "#ffb347", emissive: "#ff9a1f", emissiveIntensity: 1, side: THREE.DoubleSide });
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
      glow.emissiveIntensity = 0.85 + Math.sin(t * 13) * 0.12 + Math.sin(t * 7.3) * 0.1; // candle flicker
    },
  };
}

export const AVATARS: Record<string, () => Avatar> = { ...PEOPLE, fox, pumpkin, robot };
