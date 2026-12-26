// Full-face privacy masks: solid PBR materials rendered on the live face mesh.
// Eyes and mouth are sealed (never cut out); textures are painted in the canonical
// face mesh's UV space so features land in the right place.
import * as THREE from "three";
import { CANON_UVS } from "./canonicalFace";

const S = 1024;

// MediaPipe face mesh contours
export const LIPS_OUTER = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];
export const LIPS_INNER = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191];
export const EYE_A = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];
export const EYE_B = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466];
export const FACE_OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];

type P = [number, number];
const uv = (i: number): P => [CANON_UVS[i * 2] * S, (1 - CANON_UVS[i * 2 + 1]) * S];
const centroid = (idx: number[]): P => {
  const s = idx.reduce<P>((a, i) => { const p = uv(i); return [a[0] + p[0], a[1] + p[1]]; }, [0, 0]);
  return [s[0] / idx.length, s[1] / idx.length];
};
function trace(x: CanvasRenderingContext2D, idx: number[], scale = 1) {
  const c = centroid(idx);
  idx.forEach((i, k) => {
    const p = uv(i);
    const px = c[0] + (p[0] - c[0]) * scale, py = c[1] + (p[1] - c[1]) * scale;
    if (k) x.lineTo(px, py);
    else x.moveTo(px, py);
  });
  x.closePath();
}
const seeded = (n: number) => {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
};

function canvas(fill: string): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d")!;
  x.fillStyle = fill;
  x.fillRect(0, 0, S, S);
  return [c, x];
}

function tex(c: HTMLCanvasElement, color = false) {
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Soft blotch helper for noise-like textures. */
function blot(x: CanvasRenderingContext2D, px: number, py: number, r: number, rgba: string) {
  const g = x.createRadialGradient(px, py, 0, px, py, r);
  g.addColorStop(0, rgba);
  g.addColorStop(1, rgba.replace(/[\d.]+\)$/, "0)"));
  x.fillStyle = g;
  x.beginPath();
  x.arc(px, py, r, 0, Math.PI * 2);
  x.fill();
}

/** Sculpted-looking sockets: darkened, soft-edged eye areas (still fully opaque). */
function sockets(x: CanvasRenderingContext2D, color: string, scale = 1.7, blur = 18) {
  x.save();
  x.shadowColor = color;
  x.shadowBlur = blur;
  x.fillStyle = color;
  for (const e of [EYE_A, EYE_B]) {
    x.beginPath();
    trace(x, e, scale);
    x.fill();
  }
  x.restore();
}

function lipLine(x: CanvasRenderingContext2D, color: string, width = 4) {
  x.save();
  x.strokeStyle = color;
  x.lineWidth = width;
  x.lineCap = "round";
  x.beginPath();
  const pts = [61, 78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 291].map(uv);
  pts.forEach((p, k) => (k ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])));
  x.stroke();
  x.restore();
}

// ---------------------------------------------------------------------------

export type MaskDef = {
  material: () => THREE.Material;
  /** Material for the hood that covers hair and ears. "same" reuses the mask material. */
  hood: "same" | "fabric" | "velvet";
  /** Base colour for a "same" hood (the mask's painted colour map isn't reused on the hood). */
  hoodColor?: string;
  /** Emissive pulse, for glowing masks. */
  pulse?: boolean;
};

const chrome: MaskDef = {
  hood: "fabric",
  material: () => {
    const [c, x] = canvas("#ffffff");
    sockets(x, "#6b7280");
    lipLine(x, "#9ca3af", 5);
    const [r, rx] = canvas("#1a1a1a");
    sockets(rx, "#5a5a5a");
    return new THREE.MeshStandardMaterial({ color: "#dfe3e8", metalness: 1, roughness: 0.08, map: tex(c, true), roughnessMap: tex(r), envMapIntensity: 1.6 });
  },
};

const gilded: MaskDef = {
  hood: "velvet",
  material: () => {
    const [c, x] = canvas("#ffffff");
    sockets(x, "#7c5a1e");
    lipLine(x, "#8a6a2a", 6);
    // Engraved filigree as a bump map
    const [b, bx] = canvas("#808080");
    bx.strokeStyle = "#ffffff";
    bx.lineWidth = 5;
    for (const [e, d] of [[centroid(EYE_A), -1], [centroid(EYE_B), 1]] as const) {
      bx.beginPath();
      trace(bx, d < 0 ? EYE_A : EYE_B, 2.1);
      bx.stroke();
      bx.beginPath();
      for (let t = 0; t < 4 * Math.PI; t += 0.12) {
        const rr = 6 + t * 9;
        const px = e[0] + d * (60 + Math.cos(t) * rr), py = e[1] - 120 + Math.sin(t) * rr * 0.7;
        if (t) bx.lineTo(px, py);
        else bx.moveTo(px, py);
      }
      bx.stroke();
    }
    const f = uv(151);
    for (let k = 0; k < 7; k++) {
      bx.beginPath();
      bx.arc(f[0], f[1] - 20, 20 + k * 16, Math.PI * 1.1, Math.PI * 1.9);
      bx.stroke();
    }
    bx.lineWidth = 9;
    bx.beginPath();
    trace(bx, FACE_OVAL, 0.94);
    bx.stroke();
    return new THREE.MeshStandardMaterial({ color: "#f0c060", metalness: 1, roughness: 0.28, map: tex(c, true), bumpMap: tex(b), bumpScale: 1.5 });
  },
};

const porcelain: MaskDef = {
  hood: "velvet",
  material: () => {
    const [c, x] = canvas("#f6f2ea");
    // Painted, closed eyes and gold trim, Venetian style
    x.save();
    for (const e of [EYE_A, EYE_B]) {
      x.fillStyle = "#1f2937";
      x.beginPath();
      trace(x, e, 1.15);
      x.fill();
      x.strokeStyle = "#c9a227";
      x.lineWidth = 7;
      x.beginPath();
      trace(x, e, 1.75);
      x.stroke();
    }
    x.restore();
    blot(x, ...uv(50), 90, "rgba(244,114,182,0.35)");
    blot(x, ...uv(280), 90, "rgba(244,114,182,0.35)");
    x.fillStyle = "#b91c1c";
    x.beginPath();
    trace(x, LIPS_OUTER, 0.95);
    x.fill();
    x.strokeStyle = "#c9a227";
    x.lineWidth = 4;
    x.stroke();
    const f = uv(151);
    x.fillStyle = "#c9a227";
    for (let k = -3; k <= 3; k++) {
      x.beginPath();
      x.arc(f[0] + k * 28, f[1] - 30 + Math.abs(k) * 8, 5, 0, Math.PI * 2);
      x.fill();
    }
    return new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08 });
  },
};

const marble: MaskDef = {
  hood: "same",
  hoodColor: "#e9e6df",
  material: () => {
    const [c, x] = canvas("#efede8");
    for (let k = 0; k < 40; k++) blot(x, seeded(k) * S, seeded(k + 7) * S, 60 + seeded(k + 3) * 140, "rgba(200,196,188,0.35)");
    const [b, bx] = canvas("#808080");
    for (let k = 0; k < 26; k++) {
      let px = seeded(k * 3) * S, py = seeded(k * 5) * S;
      const w = 1 + seeded(k) * 3;
      for (const [ctx, col] of [[x, `rgba(110,110,118,${0.35 + seeded(k + 1) * 0.4})`], [bx, "#5a5a5a"]] as const) {
        ctx.strokeStyle = col;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(px, py);
      }
      for (let s = 0; s < 40; s++) {
        px += (seeded(k * 100 + s) - 0.45) * 40;
        py += (seeded(k * 200 + s) - 0.5) * 40;
        x.lineTo(px, py);
        bx.lineTo(px, py);
      }
      x.stroke();
      bx.stroke();
    }
    sockets(x, "rgba(150,146,140,0.9)", 1.6, 30);
    lipLine(x, "rgba(120,118,112,0.8)", 4);
    return new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.42, bumpMap: tex(b), bumpScale: 0.6, clearcoat: 0.3 });
  },
};

const carbon: MaskDef = {
  hood: "fabric",
  pulse: true,
  material: () => {
    const [c, x] = canvas("#151515");
    // 2×2 twill weave
    for (let yy = 0; yy < S; yy += 16) {
      for (let xx = 0; xx < S; xx += 16) {
        const k = ((xx / 16) + (yy / 16)) % 4 < 2;
        const g = x.createLinearGradient(xx, yy, k ? xx + 16 : xx, k ? yy : yy + 16);
        g.addColorStop(0, "#0d0d0d");
        g.addColorStop(0.5, "#2a2a2a");
        g.addColorStop(1, "#0d0d0d");
        x.fillStyle = g;
        x.fillRect(xx, yy, 16, 16);
      }
    }
    // Visor slit across both eyes (emissive)
    const [e, ex] = canvas("#000000");
    const a = centroid(EYE_A), b2 = centroid(EYE_B);
    ex.save();
    ex.shadowColor = "#22d3ee";
    ex.shadowBlur = 24;
    ex.fillStyle = "#22d3ee";
    ex.beginPath();
    ex.moveTo(a[0] - 90, a[1] - 14);
    ex.lineTo(b2[0] + 90, b2[1] - 14);
    ex.lineTo(b2[0] + 70, b2[1] + 18);
    ex.lineTo(a[0] - 70, a[1] + 18);
    ex.closePath();
    ex.fill();
    ex.restore();
    x.fillStyle = "#050505";
    x.fillRect(a[0] - 95, a[1] - 22, b2[0] - a[0] + 190, 46);
    return new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.35, clearcoat: 0.9, clearcoatRoughness: 0.1, emissive: "#ffffff", emissiveMap: tex(e, true), emissiveIntensity: 2.2 });
  },
};

const lava: MaskDef = {
  hood: "fabric",
  pulse: true,
  material: () => {
    const [c, x] = canvas("#1c1714");
    for (let k = 0; k < 220; k++) blot(x, seeded(k) * S, seeded(k + 9) * S, 14 + seeded(k + 2) * 40, `rgba(${seeded(k + 4) < 0.5 ? "60,52,48" : "10,8,8"},0.6)`);
    const [e, ex] = canvas("#000000");
    const [b, bx] = canvas("#a0a0a0");
    // Branching cracks
    for (let k = 0; k < 18; k++) {
      let px = seeded(k * 13) * S, py = seeded(k * 17) * S;
      let ang = seeded(k) * Math.PI * 2;
      ex.strokeStyle = "#ff6a00";
      ex.shadowColor = "#ff3d00";
      ex.shadowBlur = 16;
      ex.lineWidth = 3 + seeded(k + 5) * 4;
      bx.strokeStyle = "#202020";
      bx.lineWidth = ex.lineWidth + 3;
      ex.beginPath();
      bx.beginPath();
      ex.moveTo(px, py);
      bx.moveTo(px, py);
      for (let s = 0; s < 14; s++) {
        ang += (seeded(k * 50 + s) - 0.5) * 1.2;
        px += Math.cos(ang) * 28;
        py += Math.sin(ang) * 28;
        ex.lineTo(px, py);
        bx.lineTo(px, py);
      }
      ex.stroke();
      bx.stroke();
    }
    ex.shadowBlur = 0;
    // Glowing eyes
    ex.fillStyle = "#ffae00";
    for (const eye of [EYE_A, EYE_B]) {
      ex.beginPath();
      trace(ex, eye, 1.0);
      ex.fill();
    }
    return new THREE.MeshStandardMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.92, bumpMap: tex(b), bumpScale: 2.5, emissive: "#ffffff", emissiveMap: tex(e, true), emissiveIntensity: 1.8 });
  },
};

const crystal: MaskDef = {
  hood: "same",
  material: () =>
    new THREE.MeshPhysicalMaterial({
      color: "#bfe9ff", metalness: 0.15, roughness: 0.04, clearcoat: 1, flatShading: true,
      envMapIntensity: 2.6, iridescence: 0.7, iridescenceIOR: 1.6, sheen: 0.4, sheenColor: new THREE.Color("#e0f2fe"),
    }),
};

const hologram: MaskDef = {
  hood: "fabric",
  pulse: true,
  material: () => {
    const [e, ex] = canvas("#000000");
    ex.strokeStyle = "rgba(34,211,238,0.85)";
    ex.lineWidth = 2;
    for (let k = 0; k <= S; k += 32) {
      ex.beginPath(); ex.moveTo(k, 0); ex.lineTo(k, S); ex.stroke();
      ex.beginPath(); ex.moveTo(0, k); ex.lineTo(S, k); ex.stroke();
    }
    ex.strokeStyle = "#a5f3fc";
    ex.lineWidth = 5;
    ex.shadowColor = "#22d3ee";
    ex.shadowBlur = 14;
    for (const contour of [EYE_A, EYE_B, LIPS_OUTER]) {
      ex.beginPath();
      trace(ex, contour, contour === LIPS_OUTER ? 1 : 1.3);
      ex.stroke();
    }
    ex.beginPath();
    trace(ex, FACE_OVAL, 0.97);
    ex.stroke();
    return new THREE.MeshStandardMaterial({ color: "#04121a", roughness: 0.3, metalness: 0.4, emissive: "#ffffff", emissiveMap: tex(e, true), emissiveIntensity: 1.6 });
  },
};

const bronze: MaskDef = {
  hood: "same",
  hoodColor: "#8f6a3e",
  material: () => {
    const [c, x] = canvas("#ffffff");
    for (let k = 0; k < 120; k++) blot(x, seeded(k) * S, seeded(k + 11) * S, 20 + seeded(k + 3) * 70, "rgba(76,140,120,0.55)");
    sockets(x, "#4a3a22", 1.6, 24);
    lipLine(x, "#3a2a18", 5);
    const [b, bx] = canvas("#808080");
    for (let k = 0; k < 600; k++) blot(bx, seeded(k * 3) * S, seeded(k * 7) * S, 4 + seeded(k) * 12, `rgba(${seeded(k + 1) < 0.5 ? "60,60,60" : "190,190,190"},0.6)`);
    return new THREE.MeshStandardMaterial({ color: "#b07a45", metalness: 0.85, roughness: 0.42, map: tex(c, true), bumpMap: tex(b), bumpScale: 0.8 });
  },
};

const wood: MaskDef = {
  hood: "same",
  hoodColor: "#6e4424",
  material: () => {
    const [c, x] = canvas("#8a5a32");
    const [b, bx] = canvas("#808080");
    for (let yy = 0; yy < S; yy += 2) {
      // Fine grain with slow waviness and a little noise.
      const n = Math.sin(yy * 0.16 + Math.sin(yy * 0.013) * 6) * 0.35 + 0.5 + (seeded(yy) - 0.5) * 0.25;
      x.fillStyle = `rgba(${70 + n * 60},${40 + n * 35},${20 + n * 15},0.9)`;
      x.fillRect(0, yy, S, 2);
      bx.fillStyle = `rgb(${100 + n * 80},${100 + n * 80},${100 + n * 80})`;
      bx.fillRect(0, yy, S, 2);
    }
    sockets(x, "rgba(40,22,10,0.95)", 1.6, 20);
    lipLine(x, "#2a160a", 6);
    return new THREE.MeshStandardMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.7, bumpMap: tex(b), bumpScale: 1.2 });
  },
};

export const MASKS: Record<string, MaskDef> = { chrome, gilded, porcelain, marble, carbon, lava, crystal, hologram, bronze, wood };

export function hoodMaterial(def: MaskDef, mask: THREE.Material): THREE.Material {
  const kind = def.hood;
  if (kind === "same") {
    // Same finish, minus the face-specific colour map (sockets, lips).
    const m = mask.clone() as THREE.MeshStandardMaterial;
    m.map = null;
    m.emissiveMap = null;
    m.emissive?.set("#000000");
    if (def.hoodColor) m.color.set(def.hoodColor);
    return m;
  }
  return new THREE.MeshPhysicalMaterial({
    color: kind === "velvet" ? "#2a0f2e" : "#101114",
    roughness: 0.85,
    sheen: 1,
    sheenRoughness: 0.5,
    sheenColor: new THREE.Color(kind === "velvet" ? "#8b5cf6" : "#6b7280"),
  });
}
