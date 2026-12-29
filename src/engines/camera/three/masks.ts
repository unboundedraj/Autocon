// Full-face privacy masks: solid PBR materials rendered on the live face mesh.
// Eyes are sealed and the mouth is either sealed or filled with a painted mouth (never cut out); textures are painted in the canonical
// face mesh's UV space so features land in the right place.
import * as THREE from "three";
import { CANON_INDICES, CANON_UVS } from "./canonicalFace";
import type { CustomPattern, CustomSpec } from "../lenses";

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
// Sculpting. The mask mesh follows your live face, so fine relief (brows, nose,
// cheekbones, lips) is painted into a bump map in the face's UV space.

const BROW_A = [70, 63, 105, 66, 107];
const BROW_B = [300, 293, 334, 296, 336];
const NOSE_BRIDGE = [168, 6, 197, 195, 5, 4];
const FOLD_A = [129, 203, 206, 216];
const FOLD_B = [358, 423, 426, 436];

/** Draw with a Gaussian blur (canvas `filter`; browsers without it just draw sharp). */
function soft(x: CanvasRenderingContext2D, blur: number, draw: () => void) {
  x.save();
  x.filter = `blur(${blur}px)`;
  draw();
  x.restore();
}

function polyline(x: CanvasRenderingContext2D, idx: number[], color: string, width: number) {
  x.strokeStyle = color;
  x.lineWidth = width;
  x.lineCap = x.lineJoin = "round";
  x.beginPath();
  idx.map(uv).forEach((p, k) => (k ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])));
  x.stroke();
}

const mid = (a: number, b: number, t = 0.5): P => {
  const p = uv(a), q = uv(b);
  return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
};

/** Facial relief for a bump map (mid-grey base: lighter is raised, darker is recessed). */
function sculpt(x: CanvasRenderingContext2D, k = 1) {
  const w = (a: number) => `rgba(255,255,255,${Math.min(1, a * k)})`;
  const d = (a: number) => `rgba(0,0,0,${Math.min(1, a * k)})`;
  soft(x, 16, () => {
    polyline(x, BROW_A, w(0.6), 34);
    polyline(x, BROW_B, w(0.6), 34);
    polyline(x, NOSE_BRIDGE, w(0.55), 30);
  });
  soft(x, 22, () => {
    x.fillStyle = d(0.55);
    for (const e of [EYE_A, EYE_B]) { x.beginPath(); trace(x, e, 2.0); x.fill(); }
  });
  soft(x, 7, () => {
    // Eyelids bulge over the eyeball.
    x.fillStyle = w(0.45);
    for (const e of [EYE_A, EYE_B]) { x.beginPath(); trace(x, e, 1.05); x.fill(); }
    x.strokeStyle = d(0.5);
    x.lineWidth = 5;
    for (const e of [EYE_A, EYE_B]) { x.beginPath(); trace(x, e, 1.45); x.stroke(); }
  });
  blot(x, ...uv(4), 46, w(0.55)); // nose tip
  blot(x, ...uv(98), 24, d(0.7)); // nostrils
  blot(x, ...uv(327), 24, d(0.7));
  blot(x, ...uv(123), 110, w(0.32)); // cheekbones
  blot(x, ...uv(352), 110, w(0.32));
  soft(x, 10, () => {
    polyline(x, FOLD_A, d(0.45), 14);
    polyline(x, FOLD_B, d(0.45), 14);
  });
  soft(x, 5, () => {
    x.fillStyle = w(0.5);
    x.beginPath();
    trace(x, LIPS_OUTER, 1);
    x.fill();
    // Philtrum ridges
    polyline(x, [0, 164], w(0.3), 8);
    x.save();
    x.translate(-12, 0); polyline(x, [37, 2], w(0.25), 6);
    x.translate(24, 0); polyline(x, [267, 2], w(0.25), 6);
    x.restore();
  });
  lipLine(x, d(0.8), 6);
  blot(x, ...mid(17, 152, 0.3), 34, d(0.5)); // groove under the lower lip
  blot(x, ...mid(17, 152, 0.68), 70, w(0.4)); // chin
}

/** Baked ambient occlusion for a colour map: deepens sockets, nostrils and folds. */
function cavity(x: CanvasRenderingContext2D, rgb = "0,0,0", k = 1) {
  const c = (a: number) => `rgba(${rgb},${Math.min(1, a * k)})`;
  soft(x, 26, () => {
    x.fillStyle = c(0.35);
    for (const e of [EYE_A, EYE_B]) { x.beginPath(); trace(x, e, 1.9); x.fill(); }
  });
  blot(x, ...uv(98), 20, c(0.6));
  blot(x, ...uv(327), 20, c(0.6));
  soft(x, 12, () => {
    polyline(x, FOLD_A, c(0.22), 16);
    polyline(x, FOLD_B, c(0.22), 16);
  });
  blot(x, ...mid(17, 152, 0.3), 30, c(0.3));
}

/** A fresh mid-grey bump canvas with the face sculpt already applied. */
function sculptCanvas(k = 1): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const [b, bx] = canvas("#808080");
  sculpt(bx, k);
  return [b, bx];
}

// ---------------------------------------------------------------------------

export type MouthDef = {
  /** "tongue": open mouth shows teeth and a tongue. "teeth": two rows of teeth (skull). */
  kind: "tongue" | "teeth";
  tongue?: string;
  forked?: boolean;
  teeth?: string;
  /** Inside of the mouth. */
  inside?: string;
};

export type MaskDef = {
  material: () => THREE.Material;
  /** Material for the hood that covers hair and ears. "same" reuses the mask material. */
  hood: "same" | "fabric" | "velvet";
  /** Base colour for a "same" hood (the mask's painted colour map isn't reused on the hood). */
  hoodColor?: string;
  /** Lit by the photographed studio, which gives metal something to reflect. */
  metal?: boolean;
  /** Emissive pulse, for glowing masks. */
  pulse?: boolean;
  /** Open mouth: show a painted mouth instead of keeping it sealed with the mask surface. */
  mouth?: MouthDef;
  /** Head-tracked extras such as ears, horns or feathers (canonical face space, cm). */
  extras?: () => THREE.Object3D;
};

const TONGUE: MouthDef = { kind: "tongue" };

const chrome: MaskDef = {
  metal: true,
  hood: "fabric",
  mouth: TONGUE,
  material: () => {
    const [c, x] = canvas("#ffffff");
    sockets(x, "#6b7280");
    cavity(x, "40,44,52", 0.8);
    lipLine(x, "#9ca3af", 5);
    const [r, rx] = canvas("#1a1a1a");
    sockets(rx, "#5a5a5a");
    const [b] = sculptCanvas(1.1);
    return new THREE.MeshStandardMaterial({ color: "#dfe3e8", metalness: 1, roughness: 0.08, map: tex(c, true), roughnessMap: tex(r), bumpMap: tex(b), bumpScale: 2.2, envMapIntensity: 1.6 });
  },
};

const gilded: MaskDef = {
  metal: true,
  hood: "velvet",
  mouth: TONGUE,
  material: () => {
    const [c, x] = canvas("#ffffff");
    sockets(x, "#7c5a1e");
    cavity(x, "90,60,10", 0.9);
    lipLine(x, "#8a6a2a", 6);
    // Engraved filigree on top of the sculpted face
    const [b, bx] = sculptCanvas(0.9);
    bx.strokeStyle = "#ffffff";
    bx.lineWidth = 5;
    for (const [e, dir] of [[centroid(EYE_A), -1], [centroid(EYE_B), 1]] as const) {
      bx.beginPath();
      trace(bx, dir < 0 ? EYE_A : EYE_B, 2.1);
      bx.stroke();
      bx.beginPath();
      for (let t = 0; t < 4 * Math.PI; t += 0.12) {
        const rr = 6 + t * 9;
        const px = e[0] + dir * (60 + Math.cos(t) * rr), py = e[1] - 120 + Math.sin(t) * rr * 0.7;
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
    return new THREE.MeshStandardMaterial({ color: "#f0c060", metalness: 1, roughness: 0.26, map: tex(c, true), bumpMap: tex(b), bumpScale: 1.8 });
  },
};

const porcelain: MaskDef = {
  hood: "velvet",
  material: () => {
    const [c, x] = canvas("#f6f2ea");
    cavity(x, "120,100,90", 0.5);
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
    // Painted lashes
    x.strokeStyle = "#1f2937";
    x.lineWidth = 3;
    for (const e of [EYE_A, EYE_B]) {
      const c0 = centroid(e);
      for (let k = -4; k <= 4; k++) {
        const a = -Math.PI / 2 + k * 0.22;
        x.beginPath();
        x.moveTo(c0[0] + Math.cos(a) * 34, c0[1] + Math.sin(a) * 14);
        x.lineTo(c0[0] + Math.cos(a) * 46, c0[1] + Math.sin(a) * 26);
        x.stroke();
      }
    }
    soft(x, 4, () => polyline(x, BROW_A, "#5b4636", 7));
    soft(x, 4, () => polyline(x, BROW_B, "#5b4636", 7));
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
    const [b] = sculptCanvas(0.8);
    return new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.22, bumpMap: tex(b), bumpScale: 1.2, clearcoat: 1, clearcoatRoughness: 0.08 });
  },
};

const marble: MaskDef = {
  hood: "same",
  hoodColor: "#e9e6df",
  material: () => {
    const [c, x] = canvas("#efede8");
    for (let k = 0; k < 40; k++) blot(x, seeded(k) * S, seeded(k + 7) * S, 60 + seeded(k + 3) * 140, "rgba(200,196,188,0.35)");
    const [b, bx] = sculptCanvas(1.2);
    for (let k = 0; k < 26; k++) {
      let px = seeded(k * 3) * S, py = seeded(k * 5) * S;
      const w = 1 + seeded(k) * 3;
      for (const [ctx, col] of [[x, `rgba(110,110,118,${0.35 + seeded(k + 1) * 0.4})`], [bx, "rgba(60,60,60,0.6)"]] as const) {
        ctx.strokeStyle = col;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(px, py);
      }
      for (let st = 0; st < 40; st++) {
        px += (seeded(k * 100 + st) - 0.45) * 40;
        py += (seeded(k * 200 + st) - 0.5) * 40;
        x.lineTo(px, py);
        bx.lineTo(px, py);
      }
      x.stroke();
      bx.stroke();
    }
    cavity(x, "90,86,80", 0.9);
    sockets(x, "rgba(150,146,140,0.6)", 1.6, 30);
    lipLine(x, "rgba(120,118,112,0.8)", 4);
    return new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.4, bumpMap: tex(b), bumpScale: 1.4, clearcoat: 0.3 });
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
    cavity(x, "0,0,0", 1);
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
    // Thin cyan seam lines along the cheekbones and jaw
    ex.save();
    ex.shadowColor = "#22d3ee";
    ex.shadowBlur = 10;
    polyline(ex, [234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 152], "rgba(34,211,238,0.7)", 3);
    polyline(ex, [454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152], "rgba(34,211,238,0.7)", 3);
    ex.restore();
    x.fillStyle = "#050505";
    x.fillRect(a[0] - 95, a[1] - 22, b2[0] - a[0] + 190, 46);
    const [b] = sculptCanvas(1);
    return new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.35, bumpMap: tex(b), bumpScale: 1.6, clearcoat: 0.9, clearcoatRoughness: 0.1, emissive: "#ffffff", emissiveMap: tex(e, true), emissiveIntensity: 2.2 });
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
      for (let st = 0; st < 14; st++) {
        ang += (seeded(k * 50 + st) - 0.5) * 1.2;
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
    return new THREE.MeshStandardMaterial({ color: new THREE.Color().setScalar(2.6), map: tex(c, true), roughness: 0.92, bumpMap: tex(b), bumpScale: 2.5, emissive: "#ffffff", emissiveMap: tex(e, true), emissiveIntensity: 1.8 });
  },
};

const crystal: MaskDef = {
  hood: "same",
  material: () => {
    // Facet edges and a frosty inner glow give the faceted surface more depth.
    const [c, x] = canvas("#ffffff");
    for (let k = 0; k < 30; k++) blot(x, seeded(k + 40) * S, seeded(k + 80) * S, 60 + seeded(k) * 120, "rgba(196,181,253,0.25)");
    cavity(x, "30,64,120", 0.8);
    const [b] = sculptCanvas(1.3);
    return new THREE.MeshPhysicalMaterial({
      color: "#bfe9ff", map: tex(c, true), metalness: 0.15, roughness: 0.04, clearcoat: 1, flatShading: true,
      bumpMap: tex(b), bumpScale: 1.2,
      envMapIntensity: 2.6, iridescence: 0.8, iridescenceIOR: 1.6, sheen: 0.4, sheenColor: new THREE.Color("#e0f2fe"),
    });
  },
};

const hologram: MaskDef = {
  hood: "fabric",
  pulse: true,
  material: () => {
    const [e, ex] = canvas("#000000");
    ex.strokeStyle = "rgba(34,211,238,0.45)";
    ex.lineWidth = 2;
    for (let k = 0; k <= S; k += 32) {
      ex.beginPath(); ex.moveTo(k, 0); ex.lineTo(k, S); ex.stroke();
      ex.beginPath(); ex.moveTo(0, k); ex.lineTo(S, k); ex.stroke();
    }
    // Horizontal scan bands
    for (let yy = 0; yy < S; yy += 6) {
      ex.fillStyle = `rgba(34,211,238,${yy % 48 < 6 ? 0.25 : 0.06})`;
      ex.fillRect(0, yy, S, 2);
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
    polyline(ex, BROW_A, "#a5f3fc", 4);
    polyline(ex, BROW_B, "#a5f3fc", 4);
    polyline(ex, NOSE_BRIDGE, "#a5f3fc", 3);
    ex.beginPath();
    trace(ex, FACE_OVAL, 0.97);
    ex.stroke();
    const [b] = sculptCanvas(0.9);
    return new THREE.MeshStandardMaterial({ color: "#04121a", roughness: 0.3, metalness: 0.4, bumpMap: tex(b), bumpScale: 1.4, emissive: "#ffffff", emissiveMap: tex(e, true), emissiveIntensity: 1.6 });
  },
};

const bronze: MaskDef = {
  metal: true,
  hood: "same",
  hoodColor: "#8f6a3e",
  material: () => {
    const [c, x] = canvas("#ffffff");
    for (let k = 0; k < 120; k++) blot(x, seeded(k) * S, seeded(k + 11) * S, 20 + seeded(k + 3) * 70, "rgba(76,140,120,0.55)");
    cavity(x, "40,70,60", 1.1); // verdigris gathers in the recesses
    sockets(x, "#4a3a22", 1.6, 24);
    lipLine(x, "#3a2a18", 5);
    const [b, bx] = sculptCanvas(1.2);
    for (let k = 0; k < 600; k++) blot(bx, seeded(k * 3) * S, seeded(k * 7) * S, 4 + seeded(k) * 12, `rgba(${seeded(k + 1) < 0.5 ? "60,60,60" : "190,190,190"},0.35)`);
    return new THREE.MeshStandardMaterial({ color: "#b07a45", metalness: 0.85, roughness: 0.4, map: tex(c, true), bumpMap: tex(b), bumpScale: 1.6 });
  },
};

const wood: MaskDef = {
  hood: "same",
  hoodColor: "#6e4424",
  mouth: TONGUE,
  material: () => {
    const [c, x] = canvas("#8a5a32");
    const [b, bx] = sculptCanvas(1.3);
    for (let yy = 0; yy < S; yy += 2) {
      // Fine grain with slow waviness and a little noise.
      const n = Math.sin(yy * 0.16 + Math.sin(yy * 0.013) * 6) * 0.35 + 0.5 + (seeded(yy) - 0.5) * 0.25;
      x.fillStyle = `rgba(${70 + n * 60},${40 + n * 35},${20 + n * 15},0.9)`;
      x.fillRect(0, yy, S, 2);
      bx.fillStyle = `rgba(${100 + n * 80},${100 + n * 80},${100 + n * 80},0.35)`;
      bx.fillRect(0, yy, S, 2);
    }
    cavity(x, "30,16,6", 1.1);
    sockets(x, "rgba(40,22,10,0.9)", 1.6, 20);
    lipLine(x, "#2a160a", 6);
    return new THREE.MeshStandardMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.7, bumpMap: tex(b), bumpScale: 2 });
  },
};

// ------------------------------------------------------------- material variants

const obsidian: MaskDef = {
  hood: "same",
  hoodColor: "#0b0b0f",
  material: () => {
    const [c, x] = canvas("#0b0b0f");
    for (let k = 0; k < 24; k++) blot(x, seeded(k + 300) * S, seeded(k + 400) * S, 80 + seeded(k) * 160, "rgba(76,29,149,0.18)");
    const [b, bx] = sculptCanvas(1.2);
    // Conchoidal ripples, like chipped volcanic glass
    for (let k = 0; k < 14; k++) {
      const cx = seeded(k + 500) * S, cy = seeded(k + 600) * S;
      for (let r = 10; r < 120; r += 9) {
        bx.strokeStyle = `rgba(${r % 18 ? 200 : 60},${r % 18 ? 200 : 60},${r % 18 ? 200 : 60},0.25)`;
        bx.lineWidth = 3;
        bx.beginPath();
        bx.arc(cx, cy, r, 0, Math.PI * 2);
        bx.stroke();
      }
    }
    return new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.06, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.02, bumpMap: tex(b), bumpScale: 1.6, envMapIntensity: 1.8 });
  },
};

const jade: MaskDef = {
  hood: "same",
  hoodColor: "#2f7d5b",
  material: () => {
    const [c, x] = canvas("#3f9a6e");
    for (let k = 0; k < 70; k++) blot(x, seeded(k + 700) * S, seeded(k + 800) * S, 40 + seeded(k) * 140, `rgba(${seeded(k + 2) < 0.5 ? "220,245,225" : "20,80,55"},0.22)`);
    // Cloudy veins
    for (let k = 0; k < 12; k++) {
      let px = seeded(k + 900) * S, py = seeded(k + 950) * S;
      x.strokeStyle = "rgba(225,245,230,0.35)";
      x.lineWidth = 6 + seeded(k) * 10;
      soft(x, 6, () => {
        x.beginPath();
        x.moveTo(px, py);
        for (let st = 0; st < 20; st++) {
          px += (seeded(k * 30 + st) - 0.5) * 70;
          py += (seeded(k * 40 + st) - 0.4) * 50;
          x.lineTo(px, py);
        }
        x.stroke();
      });
    }
    cavity(x, "10,50,30", 1);
    const [b] = sculptCanvas(1.2);
    return new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.12, sheen: 0.6, sheenColor: new THREE.Color("#b7f7d0"), bumpMap: tex(b), bumpScale: 1.4 });
  },
};

const rosegold: MaskDef = {
  metal: true,
  hood: "velvet",
  mouth: TONGUE,
  material: () => {
    const [c, x] = canvas("#ffffff");
    cavity(x, "120,60,60", 0.8);
    lipLine(x, "#b9787a", 5);
    const [b, bx] = sculptCanvas(1.1);
    // Fine brushed-metal streaks
    for (let yy = 0; yy < S; yy += 1) {
      const v = 128 + (seeded(yy * 7) - 0.5) * 50;
      bx.fillStyle = `rgba(${v},${v},${v},0.25)`;
      bx.fillRect(0, yy, S, 1);
    }
    return new THREE.MeshStandardMaterial({ color: "#f0b8a8", metalness: 1, roughness: 0.2, map: tex(c, true), bumpMap: tex(b), bumpScale: 1.8, envMapIntensity: 1.5 });
  },
};

const ice: MaskDef = {
  hood: "same",
  hoodColor: "#cfe9f7",
  material: () => {
    const [c, x] = canvas("#e6f6ff");
    for (let k = 0; k < 50; k++) blot(x, seeded(k + 1000) * S, seeded(k + 1100) * S, 30 + seeded(k) * 110, "rgba(125,190,230,0.25)");
    cavity(x, "40,110,170", 1);
    const [b, bx] = sculptCanvas(1.1);
    // Frost cracks
    for (let k = 0; k < 40; k++) {
      let px = seeded(k + 1200) * S, py = seeded(k + 1300) * S;
      let ang = seeded(k + 1400) * Math.PI * 2;
      for (const [ctx, col] of [[x, "rgba(255,255,255,0.75)"], [bx, "rgba(40,40,40,0.5)"]] as const) {
        ctx.strokeStyle = col;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(px, py);
      }
      for (let st = 0; st < 6; st++) {
        ang += (seeded(k * 9 + st) - 0.5) * 1.4;
        px += Math.cos(ang) * 22;
        py += Math.sin(ang) * 22;
        x.lineTo(px, py);
        bx.lineTo(px, py);
      }
      x.stroke();
      bx.stroke();
    }
    return new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05, sheen: 0.8, sheenColor: new THREE.Color("#bae6fd"), iridescence: 0.25, bumpMap: tex(b), bumpScale: 1.6, envMapIntensity: 2 });
  },
};

const neon: MaskDef = {
  hood: "fabric",
  pulse: true,
  material: () => {
    // The face mesh's own triangle edges, drawn as glowing lines on an opaque black face.
    const [e, ex] = canvas("#000000");
    ex.strokeStyle = "rgba(217,70,239,0.85)";
    ex.lineWidth = 1.6;
    ex.beginPath();
    for (let i = 0; i < CANON_INDICES.length; i += 3) {
      const a = uv(CANON_INDICES[i]), b = uv(CANON_INDICES[i + 1]), c = uv(CANON_INDICES[i + 2]);
      ex.moveTo(a[0], a[1]); ex.lineTo(b[0], b[1]); ex.lineTo(c[0], c[1]); ex.closePath();
    }
    ex.stroke();
    ex.shadowColor = "#22d3ee";
    ex.shadowBlur = 12;
    ex.strokeStyle = "#67e8f9";
    ex.lineWidth = 4;
    for (const contour of [EYE_A, EYE_B, LIPS_OUTER, FACE_OVAL]) {
      ex.beginPath();
      trace(ex, contour, contour === FACE_OVAL ? 0.97 : 1.1);
      ex.stroke();
    }
    const [b] = sculptCanvas(0.8);
    return new THREE.MeshStandardMaterial({ color: "#050208", roughness: 0.4, metalness: 0.3, bumpMap: tex(b), bumpScale: 1.2, emissive: "#ffffff", emissiveMap: tex(e, true), emissiveIntensity: 1.8 });
  },
};

// ------------------------------------------------------------------ creatures

/** Fur: many short strokes following a direction field, into colour and bump maps. */
function fur(x: CanvasRenderingContext2D, bx: CanvasRenderingContext2D, colors: string[], seed: number) {
  const cx = S / 2, cy = S * 0.45;
  for (let k = 0; k < 9000; k++) {
    const px = seeded(seed + k) * S, py = seeded(seed + k * 3 + 1) * S;
    // Fur grows outward from the nose.
    const ang = Math.atan2(py - cy, px - cx) + (seeded(k + seed * 2) - 0.5) * 0.6;
    const len = 8 + seeded(k + 7) * 14;
    const col = colors[Math.floor(seeded(k + 11) * colors.length)];
    x.strokeStyle = col;
    x.lineWidth = 1.5;
    x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(ang) * len, py + Math.sin(ang) * len); x.stroke();
    const v = seeded(k + 13) < 0.5 ? 200 : 60;
    bx.strokeStyle = `rgba(${v},${v},${v},0.35)`;
    bx.lineWidth = 1.5;
    bx.beginPath(); bx.moveTo(px, py); bx.lineTo(px + Math.cos(ang) * len, py + Math.sin(ang) * len); bx.stroke();
  }
}

const fox: MaskDef = {
  hood: "same",
  hoodColor: "#c8581d",
  mouth: { kind: "tongue", tongue: "#e86a86" },
  material: () => {
    const [c, x] = canvas("#c8581d");
    const [b, bx] = sculptCanvas(0.9);
    fur(x, bx, ["#b54d17", "#d9692a", "#e07b38", "#a3430f"], 1);
    // White muzzle and cheeks
    soft(x, 26, () => {
      x.fillStyle = "#f5efe6";
      x.beginPath();
      const pts = [234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 152, 377, 400, 378, 379, 365, 397, 288, 361, 323, 454, 352, 266, 425, 2, 205, 36, 123].map(uv);
      pts.forEach((p, k) => (k ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])));
      x.closePath();
      x.fill();
    });
    fur(x, bx, ["rgba(245,239,230,0.6)", "rgba(230,222,210,0.6)"], 5000);
    // Dark eye markings sweeping outward
    soft(x, 8, () => {
      x.fillStyle = "#2b1a12";
      for (const [e, dir] of [[EYE_A, -1], [EYE_B, 1]] as const) {
        const c0 = centroid(e);
        x.beginPath();
        trace(x, e, 1.35);
        x.fill();
        x.beginPath();
        x.moveTo(c0[0], c0[1] - 12);
        x.quadraticCurveTo(c0[0] + dir * 60, c0[1] - 30, c0[0] + dir * 95, c0[1] - 40);
        x.quadraticCurveTo(c0[0] + dir * 60, c0[1] + 6, c0[0], c0[1] + 12);
        x.fill();
      }
    });
    // Amber eyes with slit pupils painted on the closed lids
    for (const e of [EYE_A, EYE_B]) {
      const c0 = centroid(e);
      x.fillStyle = "#f59e0b";
      x.beginPath(); x.ellipse(c0[0], c0[1], 26, 13, 0, 0, Math.PI * 2); x.fill();
      x.fillStyle = "#111";
      x.beginPath(); x.ellipse(c0[0], c0[1], 4, 12, 0, 0, Math.PI * 2); x.fill();
      x.fillStyle = "rgba(255,255,255,0.8)";
      x.beginPath(); x.arc(c0[0] - 8, c0[1] - 5, 3.5, 0, Math.PI * 2); x.fill();
    }
    // Big black nose
    const n = uv(4);
    x.fillStyle = "#121212";
    x.beginPath(); x.ellipse(n[0], n[1] + 6, 46, 30, 0, 0, Math.PI * 2); x.fill();
    x.fillStyle = "rgba(255,255,255,0.25)";
    x.beginPath(); x.ellipse(n[0] - 10, n[1] - 6, 14, 7, -0.3, 0, Math.PI * 2); x.fill();
    blot(bx, n[0], n[1] + 6, 50, "rgba(255,255,255,0.6)");
    polyline(x, [2, 0], "#2b1a12", 5);
    lipLine(x, "#2b1a12", 6);
    // Whisker dots
    x.fillStyle = "#3b2416";
    for (const side of [-1, 1]) for (let k = 0; k < 6; k++) {
      x.beginPath(); x.arc(n[0] + side * (40 + (k % 3) * 16), n[1] + 44 + Math.floor(k / 3) * 14, 3, 0, Math.PI * 2); x.fill();
    }
    return new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.85, sheen: 0.8, sheenRoughness: 0.6, sheenColor: new THREE.Color("#ffd2a8"), bumpMap: tex(b), bumpScale: 1.6 });
  },
};

const skull: MaskDef = {
  hood: "fabric",
  mouth: { kind: "teeth", teeth: "#e9e0c9", inside: "#050505" },
  material: () => {
    const [c, x] = canvas("#e6dcc4");
    for (let k = 0; k < 90; k++) blot(x, seeded(k + 2000) * S, seeded(k + 2100) * S, 20 + seeded(k) * 90, `rgba(${seeded(k + 1) < 0.5 ? "170,150,110" : "250,245,230"},0.3)`);
    const [b, bx] = sculptCanvas(1.2);
    // Deep sockets
    soft(x, 10, () => {
      x.fillStyle = "#0a0806";
      for (const e of [EYE_A, EYE_B]) { x.beginPath(); trace(x, e, 2.3); x.fill(); }
    });
    soft(bx, 12, () => {
      bx.fillStyle = "#000";
      for (const e of [EYE_A, EYE_B]) { bx.beginPath(); trace(bx, e, 2.4); bx.fill(); }
    });
    // Nose cavity (inverted heart)
    const n = uv(4), t = uv(6);
    x.fillStyle = "#0a0806";
    x.beginPath();
    x.moveTo(n[0], (n[1] + t[1]) / 2);
    x.bezierCurveTo(n[0] - 40, n[1] - 10, n[0] - 36, n[1] + 30, n[0], n[1] + 26);
    x.bezierCurveTo(n[0] + 36, n[1] + 30, n[0] + 40, n[1] - 10, n[0], (n[1] + t[1]) / 2);
    x.fill();
    // Cheek hollows
    blot(x, ...uv(205), 70, "rgba(90,70,40,0.45)");
    blot(x, ...uv(425), 70, "rgba(90,70,40,0.45)");
    // Teeth over the lips
    const l = uv(61), r = uv(291), top = uv(0), bot = uv(17);
    const n2 = 10;
    for (let k = 0; k < n2; k++) {
      const tx = l[0] + ((r[0] - l[0]) * (k + 0.5)) / n2;
      const curve = Math.sin(((k + 0.5) / n2) * Math.PI) * 10;
      for (const [y0, y1] of [[top[1] - 6 - curve, (top[1] + bot[1]) / 2], [(top[1] + bot[1]) / 2, bot[1] + 6 + curve]]) {
        x.fillStyle = "#f2ead6";
        x.strokeStyle = "#3a3024";
        x.lineWidth = 2.5;
        x.beginPath();
        x.roundRect(tx - (r[0] - l[0]) / n2 / 2 + 1, y0, (r[0] - l[0]) / n2 - 2, y1 - y0, 5);
        x.fill();
        x.stroke();
      }
    }
    // Cracks
    for (let k = 0; k < 5; k++) {
      let px = uv(151)[0] + (seeded(k + 2300) - 0.5) * 300, py = uv(151)[1] + (seeded(k + 2400) - 0.5) * 120;
      x.strokeStyle = "rgba(60,45,30,0.7)";
      x.lineWidth = 2;
      x.beginPath(); x.moveTo(px, py);
      for (let st = 0; st < 7; st++) { px += (seeded(k * 11 + st) - 0.5) * 40; py += seeded(k * 13 + st) * 22; x.lineTo(px, py); }
      x.stroke();
    }
    return new THREE.MeshStandardMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.75, bumpMap: tex(b), bumpScale: 2 });
  },
};

const alien: MaskDef = {
  hood: "same",
  hoodColor: "#8fa79a",
  mouth: { kind: "tongue", tongue: "#7c3aed" },
  material: () => {
    const [c, x] = canvas("#93ad9f");
    for (let k = 0; k < 80; k++) blot(x, seeded(k + 3000) * S, seeded(k + 3100) * S, 20 + seeded(k) * 60, `rgba(${seeded(k + 2) < 0.5 ? "120,150,135" : "175,195,180"},0.4)`);
    cavity(x, "40,60,50", 1);
    const [b] = sculptCanvas(0.8);
    // Huge, tilted, glossy black eyes painted over the real ones
    for (const [eye, dir] of [[EYE_A, -1], [EYE_B, 1]] as const) {
      const c0 = centroid(eye);
      x.save();
      x.translate(c0[0] + dir * 14, c0[1] - 10);
      x.rotate(dir * 0.42);
      const g = x.createRadialGradient(-dir * 22, -16, 6, 0, 0, 100);
      g.addColorStop(0, "#3a3f55");
      g.addColorStop(0.35, "#0b0c12");
      g.addColorStop(1, "#000");
      x.fillStyle = g;
      x.beginPath(); x.ellipse(0, 0, 118, 64, 0, 0, Math.PI * 2); x.fill();
      x.fillStyle = "rgba(255,255,255,0.55)";
      x.beginPath(); x.ellipse(-dir * 34, -20, 18, 9, 0, 0, Math.PI * 2); x.fill();
      x.restore();
    }
    // Tiny nostrils, thin mouth
    for (const i of [98, 327]) { const p = uv(i); x.fillStyle = "#2f3d35"; x.beginPath(); x.arc(p[0], p[1], 6, 0, Math.PI * 2); x.fill(); }
    lipLine(x, "#3b4a42", 3);
    return new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.4, clearcoat: 0.6, clearcoatRoughness: 0.25, bumpMap: tex(b), bumpScale: 1.2 });
  },
};

// -------------------------------------------------------- masquerade / cultural

const volto: MaskDef = {
  hood: "velvet",
  material: () => {
    const [c, x] = canvas("#f7f1e6");
    cavity(x, "120,100,80", 0.5);
    const [b, bx] = sculptCanvas(1);
    // Gold-leaf filigree band across the eyes, plus a painted gold eye frame
    const a = centroid(EYE_A), d2 = centroid(EYE_B);
    x.fillStyle = "#1e1b4b";
    x.beginPath();
    x.moveTo(a[0] - 110, a[1] - 20);
    x.bezierCurveTo(a[0] - 40, a[1] - 80, d2[0] + 40, d2[1] - 80, d2[0] + 110, d2[1] - 20);
    x.bezierCurveTo(d2[0] + 60, d2[1] + 50, a[0] - 60, a[1] + 50, a[0] - 110, a[1] - 20);
    x.fill();
    x.strokeStyle = "#d4a537";
    x.lineWidth = 5;
    x.stroke();
    bx.strokeStyle = "#fff";
    bx.lineWidth = 5;
    for (let k = 0; k < 22; k++) {
      const t = k / 21;
      const px = a[0] - 90 + (d2[0] - a[0] + 180) * t;
      const py = a[1] - 30 - Math.sin(t * Math.PI) * 40;
      x.strokeStyle = "#e3b341";
      x.lineWidth = 3;
      x.beginPath(); x.arc(px, py, 10, 0, Math.PI * 1.5); x.stroke();
      bx.beginPath(); bx.arc(px, py, 10, 0, Math.PI * 1.5); bx.stroke();
    }
    for (const e of [EYE_A, EYE_B]) {
      x.fillStyle = "#0b0a1a";
      x.beginPath(); trace(x, e, 1.2); x.fill();
      x.strokeStyle = "#e3b341";
      x.lineWidth = 4;
      x.beginPath(); trace(x, e, 1.5); x.stroke();
    }
    // Painted gold lips and a beauty mark
    x.fillStyle = "#c9a227";
    x.beginPath(); trace(x, LIPS_OUTER, 0.9); x.fill();
    x.fillStyle = "#1e1b4b";
    const m = uv(425);
    x.beginPath(); x.arc(m[0], m[1] - 20, 6, 0, Math.PI * 2); x.fill();
    return new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1, bumpMap: tex(b), bumpScale: 1.4 });
  },
  extras: () => {
    // A fan of feathers on one temple, with a jewel at the base
    const root = new THREE.Group();
    const colors = ["#4c1d95", "#6d28d9", "#1e1b4b", "#a16207", "#7c3aed"];
    for (let k = 0; k < 7; k++) {
      const mat = new THREE.MeshPhysicalMaterial({ color: colors[k % colors.length], roughness: 0.6, sheen: 1, sheenColor: new THREE.Color("#e9d5ff"), side: THREE.DoubleSide });
      const f = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 24), mat);
      f.scale.set(1.3, 8 + (k % 3) * 1.5, 0.25);
      const g = new THREE.Group();
      g.add(f);
      f.position.y = f.scale.y;
      g.position.set(7.4, 7.5, 1.5);
      g.rotation.set(-0.2, 0.2, -0.9 + k * 0.22);
      root.add(g);
    }
    const jewel = new THREE.Mesh(new THREE.IcosahedronGeometry(1.5, 0), new THREE.MeshPhysicalMaterial({ color: "#a855f7", roughness: 0.05, metalness: 0.2, clearcoat: 1, flatShading: true }));
    jewel.position.set(7.2, 7.2, 3.2);
    const setting = new THREE.Mesh(new THREE.TorusGeometry(1.7, 0.35, 10, 24), new THREE.MeshStandardMaterial({ color: "#e3b341", metalness: 1, roughness: 0.25 }));
    setting.position.copy(jewel.position);
    root.add(jewel, setting);
    return root;
  },
};

const noh: MaskDef = {
  hood: "fabric",
  material: () => {
    const [c, x] = canvas("#f4efe4");
    cavity(x, "150,130,110", 0.45);
    const [b] = sculptCanvas(0.7);
    // Soft high painted eyebrows on the forehead
    for (const e of [EYE_A, EYE_B]) {
      const c0 = centroid(e);
      blot(x, c0[0], c0[1] - 150, 34, "rgba(40,36,34,0.75)");
    }
    // Narrow painted eyes
    for (const e of [EYE_A, EYE_B]) {
      x.fillStyle = "#1c1917";
      x.beginPath(); trace(x, e, 0.85); x.fill();
    }
    // Small red lips
    x.fillStyle = "#b91c1c";
    x.beginPath(); trace(x, LIPS_OUTER, 0.7); x.fill();
    // Hair parting painted along the top edge
    soft(x, 3, () => polyline(x, [109, 67, 103, 54, 21], "#1c1917", 5));
    soft(x, 3, () => polyline(x, [338, 297, 332, 284, 251], "#1c1917", 5));
    blot(x, ...uv(50), 80, "rgba(251,207,232,0.25)");
    blot(x, ...uv(280), 80, "rgba(251,207,232,0.25)");
    return new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.55, sheen: 0.4, sheenColor: new THREE.Color("#fff7ed"), bumpMap: tex(b), bumpScale: 1.1 });
  },
};

const kumadori: MaskDef = {
  hood: "fabric",
  material: () => {
    const [c, x] = canvas("#f8f5f0");
    const [b] = sculptCanvas(0.9);
    // Bold red sweeps rising from the eyes and across the cheeks, with dark outlines
    const red = "#c81e1e";
    for (const [e, dir] of [[EYE_A, -1], [EYE_B, 1]] as const) {
      const c0 = centroid(e);
      for (const [col, w] of [[red, 20], ["#7f1d1d", 6]] as const) {
        x.strokeStyle = col;
        x.lineWidth = w;
        x.lineCap = "round";
        x.beginPath();
        x.moveTo(c0[0] - dir * 30, c0[1] + 14);
        x.bezierCurveTo(c0[0] + dir * 20, c0[1] - 40, c0[0] + dir * 70, c0[1] - 130, c0[0] + dir * 40, c0[1] - 210);
        x.stroke();
        x.beginPath();
        x.moveTo(c0[0] - dir * 10, c0[1] + 40);
        x.bezierCurveTo(c0[0] + dir * 40, c0[1] + 60, c0[0] + dir * 80, c0[1] + 120, c0[0] + dir * 60, c0[1] + 190);
        x.stroke();
      }
      x.fillStyle = "#111";
      x.beginPath(); trace(x, e, 1.25); x.fill();
      x.strokeStyle = red;
      x.lineWidth = 5;
      x.beginPath(); trace(x, e, 1.55); x.stroke();
    }
    // Strong black brows
    polyline(x, BROW_A, "#111", 18);
    polyline(x, BROW_B, "#111", 18);
    // Red lips with a dark line, downturned corners
    x.fillStyle = red;
    x.beginPath(); trace(x, LIPS_OUTER, 1.05); x.fill();
    lipLine(x, "#450a0a", 5);
    return new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.5, clearcoat: 0.3, bumpMap: tex(b), bumpScale: 1.1 });
  },
};

const totem: MaskDef = {
  hood: "same",
  hoodColor: "#5b3a22",
  mouth: { kind: "tongue", tongue: "#b91c1c", teeth: "#f1e7d0" },
  material: () => {
    const [c, x] = canvas("#7a4e2d");
    const [b, bx] = sculptCanvas(1.6);
    // Wood grain
    for (let yy = 0; yy < S; yy += 3) {
      const n = Math.sin(yy * 0.09 + Math.sin(yy * 0.02) * 4) * 0.5 + 0.5;
      x.fillStyle = `rgba(${60 + n * 50},${36 + n * 30},${18 + n * 14},0.6)`;
      x.fillRect(0, yy, S, 3);
    }
    cavity(x, "20,10,4", 1.2);
    // Carved geometric bands painted red, black and teal
    const bands: [number[], string][] = [[BROW_A, "#111"], [BROW_B, "#111"]];
    for (const [idx, col] of bands) { polyline(x, idx, col, 22); polyline(bx, idx, "rgba(255,255,255,0.8)", 26); }
    for (const [e, dir] of [[EYE_A, -1], [EYE_B, 1]] as const) {
      const c0 = centroid(e);
      x.fillStyle = "#0f766e";
      x.beginPath(); x.ellipse(c0[0], c0[1], 52, 30, 0, 0, Math.PI * 2); x.fill();
      x.fillStyle = "#f1e7d0";
      x.beginPath(); x.ellipse(c0[0], c0[1], 30, 16, 0, 0, Math.PI * 2); x.fill();
      x.fillStyle = "#111";
      x.beginPath(); x.arc(c0[0], c0[1], 10, 0, Math.PI * 2); x.fill();
      // Red triangles on the cheeks
      x.fillStyle = "#b91c1c";
      for (let k = 0; k < 3; k++) {
        const py = c0[1] + 60 + k * 30;
        x.beginPath();
        x.moveTo(c0[0] + dir * 20, py);
        x.lineTo(c0[0] + dir * 60, py);
        x.lineTo(c0[0] + dir * 40, py + 24);
        x.closePath();
        x.fill();
      }
    }
    // Wide carved mouth outline
    x.strokeStyle = "#111";
    x.lineWidth = 10;
    x.beginPath(); trace(x, LIPS_OUTER, 1.15); x.stroke();
    bx.strokeStyle = "rgba(0,0,0,0.8)";
    bx.lineWidth = 12;
    bx.beginPath(); trace(bx, LIPS_OUTER, 1.15); bx.stroke();
    // Zigzag forehead band
    const f = uv(151);
    x.strokeStyle = "#0f766e";
    x.lineWidth = 8;
    x.beginPath();
    for (let k = -6; k <= 6; k++) x.lineTo(f[0] + k * 22, f[1] - 10 + (k % 2 ? 18 : 0));
    x.stroke();
    return new THREE.MeshStandardMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.75, bumpMap: tex(b), bumpScale: 2.4 });
  },
};

export const MASKS: Record<string, MaskDef> = {
  chrome, gilded, porcelain, marble, carbon, lava, crystal, hologram, bronze, wood,
  obsidian, jade, rosegold, ice, neon,
  fox, skull, alien,
  volto, noh, kumadori, totem,
};

// ---------------------------------------------------------------- custom mask

/** Darken (k < 0) or lighten (k > 0) a #rrggbb colour. */
function shade(hex: string, k: number) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k));
  return `rgb(${c.join(",")})`;
}

function star(x: CanvasRenderingContext2D, cx: number, cy: number, r: number, rot: number) {
  x.beginPath();
  for (let k = 0; k < 10; k++) {
    const a = rot - Math.PI / 2 + (k * Math.PI) / 5, rr = k % 2 ? r * 0.42 : r;
    x.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  x.closePath();
  x.fill();
}

/** Paints a repeating pattern over the whole face texture in one colour. */
function paintPattern(x: CanvasRenderingContext2D, pattern: CustomPattern, col: string) {
  x.save();
  x.fillStyle = x.strokeStyle = col;
  x.lineCap = x.lineJoin = "round";
  switch (pattern) {
    case "stripes":
      x.lineWidth = 30;
      for (let k = -S; k < S * 2; k += 78) { x.beginPath(); x.moveTo(k, 0); x.lineTo(k + S * 0.6, S); x.stroke(); }
      break;
    case "dots":
      for (let r = 0, yy = 30; yy < S + 40; yy += 62, r++) {
        for (let xx = r % 2 ? 31 : 0; xx < S + 40; xx += 62) { x.beginPath(); x.arc(xx, yy, 15, 0, Math.PI * 2); x.fill(); }
      }
      break;
    case "checks":
      for (let yy = 0; yy < S; yy += 64) for (let xx = (yy / 64) % 2 ? 64 : 0; xx < S; xx += 128) x.fillRect(xx, yy, 64, 64);
      break;
    case "zigzag":
      x.lineWidth = 16;
      for (let yy = 20; yy < S + 40; yy += 72) {
        x.beginPath();
        for (let xx = 0, k = 0; xx <= S + 40; xx += 36, k++) x.lineTo(xx, yy + (k % 2 ? 26 : 0));
        x.stroke();
      }
      break;
    case "camo":
      for (let k = 0; k < 70; k++) {
        const cx = seeded(k + 6100) * S, cy = seeded(k + 6200) * S, r = 30 + seeded(k + 6300) * 50;
        x.beginPath();
        for (let a = 0; a < 12; a++) {
          const rr = r * (0.6 + seeded(k * 17 + a) * 0.6), ang = (a / 12) * Math.PI * 2;
          x.lineTo(cx + Math.cos(ang) * rr * 1.4, cy + Math.sin(ang) * rr);
        }
        x.closePath();
        x.fill();
      }
      break;
    case "tiger":
      // Tapering stripes sweeping in from both sides of the face.
      for (let yy = 60; yy < S; yy += 70) {
        for (const d of [-1, 1]) {
          const x0 = d < 0 ? -10 : S + 10, len = 330 + seeded(yy + (d > 0 ? 7 : 0)) * 150, w = 20 + seeded(yy * 3) * 14;
          const bend = (seeded(yy * 5 + d) - 0.5) * 80;
          x.beginPath();
          x.moveTo(x0, yy - w);
          x.quadraticCurveTo(x0 - d * len * 0.5, yy - w * 0.5 + bend, x0 - d * len, yy + bend * 0.6);
          x.quadraticCurveTo(x0 - d * len * 0.5, yy + w * 0.5 + bend, x0, yy + w);
          x.closePath();
          x.fill();
        }
      }
      break;
    case "hexagons": {
      const r = 38, w = r * Math.sqrt(3);
      x.lineWidth = 7;
      for (let row = 0, yy = 0; yy < S + r; yy += r * 1.5, row++) {
        for (let xx = row % 2 ? w / 2 : 0; xx < S + w; xx += w) {
          x.beginPath();
          for (let k = 0; k < 6; k++) x.lineTo(xx + Math.cos(Math.PI / 6 + (k * Math.PI) / 3) * r, yy + Math.sin(Math.PI / 6 + (k * Math.PI) / 3) * r);
          x.closePath();
          x.stroke();
        }
      }
      break;
    }
    case "scales": {
      const r = 34;
      x.lineWidth = 6;
      for (let row = 0, yy = 0; yy < S + r; yy += r * 0.9, row++) {
        for (let xx = row % 2 ? r : 0; xx < S + r; xx += r * 2) { x.beginPath(); x.arc(xx, yy, r, 0, Math.PI); x.stroke(); }
      }
      break;
    }
    case "stars":
      for (let r = 0, yy = 40; yy < S + 40; yy += 96, r++) {
        for (let xx = r % 2 ? 48 : 0; xx < S + 40; xx += 96) star(x, xx, yy, 22, seeded(r * 31 + xx) * 0.6);
      }
      break;
    case "swirls":
      x.lineWidth = 8;
      for (let r = 0, yy = 50; yy < S + 50; yy += 110, r++) {
        for (let xx = r % 2 ? 55 : 0; xx < S + 50; xx += 110) {
          x.beginPath();
          for (let t = 0; t <= Math.PI * 4; t += 0.15) {
            const rr = (t / (Math.PI * 4)) * 40;
            x.lineTo(xx + Math.cos(t + r) * rr, yy + Math.sin(t + r) * rr);
          }
          x.stroke();
        }
      }
      break;
    case "solid":
      break;
  }
  x.restore();
}

let customRelief: HTMLCanvasElement | undefined;

/** A mask in your own colours: base colour plus a pattern in a second colour, on the sculpted face. */
export function customMask(spec: CustomSpec): MaskDef {
  return {
    hood: "same",
    hoodColor: spec.base,
    mouth: TONGUE,
    material: () => {
      const [c, x] = canvas(spec.base);
      paintPattern(x, spec.pattern, spec.ink);
      // Features read whatever the colours: shaded sockets and folds, a darker lip line.
      cavity(x, "0,0,0", 0.9);
      sockets(x, shade(spec.base, -0.55), 1.6, 22);
      lipLine(x, shade(spec.base, -0.6), 5);
      // The pattern is slightly raised, like printed enamel. The face relief is cached so
      // dragging a colour picker doesn't redo its blurs on every change.
      customRelief ??= sculptCanvas(1.1)[0];
      const [b, bx] = canvas("#808080");
      bx.drawImage(customRelief, 0, 0);
      paintPattern(bx, spec.pattern, "rgba(255,255,255,0.45)");
      return new THREE.MeshPhysicalMaterial({ color: "#ffffff", map: tex(c, true), roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.15, bumpMap: tex(b), bumpScale: 1.5 });
    },
  };
}

// ---------------------------------------------------------------- mouth inside

/**
 * Painted inside of the mouth, mapped onto a fan across the inner lips:
 * u runs corner to corner, v from the lower lip (0) to the upper lip (1), centre (0.5, 0.5) at the back.
 */
export function mouthMaterial(def: MouthDef): THREE.Material {
  const N = 512;
  const c = document.createElement("canvas");
  c.width = c.height = N;
  const x = c.getContext("2d")!;
  const g = x.createRadialGradient(N / 2, N / 2, 10, N / 2, N / 2, N * 0.55);
  g.addColorStop(0, "#080203");
  g.addColorStop(0.6, def.inside ?? "#3a0b10");
  g.addColorStop(1, def.inside ?? "#6b1820");
  x.fillStyle = g;
  x.fillRect(0, 0, N, N);
  const teeth = def.teeth ?? "#f3eee2";
  const row = (y: number, h: number, flip: boolean) => {
    const n = 8;
    for (let k = 0; k < n; k++) {
      const w = (N * 0.62) / n;
      const tx = N * 0.19 + k * w;
      const edge = Math.sin(((k + 0.5) / n) * Math.PI);
      const hh = h * (0.55 + edge * 0.45);
      const tg = x.createLinearGradient(0, y, 0, flip ? y - hh : y + hh);
      tg.addColorStop(0, teeth);
      tg.addColorStop(1, "#bdb5a2");
      x.fillStyle = tg;
      x.beginPath();
      x.roundRect(tx + 2, flip ? y - hh : y, w - 4, hh, 8);
      x.fill();
    }
  };
  // Canvas y=0 is v=1 (upper lip).
  row(0, N * 0.16, false);
  if (def.kind === "teeth") {
    row(N, N * 0.16, true);
  } else {
    // Tongue rising from the lower lip toward the centre
    const tc = def.tongue ?? "#d0475a";
    const tg = x.createRadialGradient(N / 2, N * 0.78, 10, N / 2, N * 0.82, N * 0.36);
    tg.addColorStop(0, tc);
    tg.addColorStop(0.8, tc);
    tg.addColorStop(1, "#3a0b10");
    x.fillStyle = tg;
    x.beginPath();
    x.ellipse(N / 2, N * 0.86, N * 0.3, N * 0.34, 0, Math.PI, 0);
    x.lineTo(N * 0.8, N);
    x.lineTo(N * 0.2, N);
    x.closePath();
    x.fill();
    if (def.forked) {
      x.fillStyle = "#080203";
      x.beginPath();
      x.moveTo(N / 2 - 26, N * 0.52);
      x.lineTo(N / 2, N * 0.66);
      x.lineTo(N / 2 + 26, N * 0.52);
      x.closePath();
      x.fill();
    }
    // Centre groove and papillae texture
    x.strokeStyle = "rgba(60,8,14,0.55)";
    x.lineWidth = 6;
    x.beginPath(); x.moveTo(N / 2, N * (def.forked ? 0.66 : 0.58)); x.lineTo(N / 2, N); x.stroke();
    for (let k = 0; k < 900; k++) {
      const a = seeded(k + 5000) * Math.PI, r = Math.sqrt(seeded(k + 6000));
      const px = N / 2 + Math.cos(a) * r * N * 0.28, py = N * 0.86 - Math.sin(a) * r * N * 0.32;
      x.fillStyle = seeded(k + 7000) < 0.5 ? "rgba(255,220,225,0.35)" : "rgba(80,10,20,0.35)";
      x.beginPath(); x.arc(px, py, 1.6, 0, Math.PI * 2); x.fill();
    }
    // Wet highlight
    blot(x, N * 0.42, N * 0.72, 40, "rgba(255,255,255,0.35)");
  }
  // Mostly unlit-looking: the inside of a mouth shouldn't pick up room reflections.
  return new THREE.MeshStandardMaterial({ map: tex(c, true), roughness: 0.55, envMapIntensity: 0.12, emissive: "#ffffff", emissiveMap: tex(c, true), emissiveIntensity: 0.35, side: THREE.DoubleSide });
}

let weaveTex: THREE.Texture | undefined;
/** Ribbed knit, tiled over the hood. Shared by every hood and kept for the session. */
function weave() {
  if (weaveTex) return weaveTex;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const x = c.getContext("2d")!;
  const im = x.createImageData(64, 64);
  for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) {
    const rib = Math.abs(Math.sin((i / 64) * Math.PI * 2)), knit = 0.5 + 0.5 * Math.sin((j / 64) * Math.PI * 8 + Math.cos((i / 64) * Math.PI * 4) * 1.6);
    im.data.set([255 * (0.25 + 0.5 * rib + 0.25 * knit * rib), 0, 0, 255], (j * 64 + i) * 4);
    im.data[(j * 64 + i) * 4 + 1] = im.data[(j * 64 + i) * 4 + 2] = im.data[(j * 64 + i) * 4];
  }
  x.putImageData(im, 0, 0);
  weaveTex = new THREE.CanvasTexture(c);
  weaveTex.wrapS = weaveTex.wrapT = THREE.RepeatWrapping;
  weaveTex.repeat.set(60, 22);
  weaveTex.anisotropy = 8;
  return weaveTex;
}

export function hoodMaterial(def: MaskDef, mask: THREE.Material): THREE.Material {
  const kind = def.hood;
  if (kind === "same") {
    // Same finish, minus the face-specific colour map (sockets, lips).
    const m = mask.clone() as THREE.MeshStandardMaterial;
    m.map = null;
    m.bumpMap = null; // the relief is a face, not cloth
    m.roughnessMap = null;
    m.metalnessMap = null;
    m.emissiveMap = null;
    m.emissive?.set("#000000");
    if (def.hoodColor) m.color.set(def.hoodColor);
    return m;
  }
  return new THREE.MeshPhysicalMaterial({
    color: kind === "velvet" ? "#3b1552" : "#1c1e23",
    roughness: 0.9,
    sheen: 0.5,
    sheenRoughness: 0.45,
    sheenColor: new THREE.Color(kind === "velvet" ? "#7c4bd0" : "#4b5563"),
    bumpMap: weave(),
    bumpScale: kind === "velvet" ? 0.5 : 1.2,
  });
}
