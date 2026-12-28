// Costumes: outfits drawn onto the tracked upper body (shoulders, arms, torso).
//
// Each costume draws its torso in a body-local frame: origin between the shoulders,
// x along the shoulder line (shoulders at ±0.5), y down the body, 1 unit = shoulder width.
// Sleeves are drawn in canvas space along the tracked arms.
import type { Body, BodyPt, Pt } from "./vision";

export type Costume = {
  id: string;
  name: string;
  emoji?: string;
  swatch?: string;
  draw?: (c: Ctx2D, f: BodyFrame, t: number) => void;
};

type Ctx2D = CanvasRenderingContext2D;

type Arm = { s: Pt; e: Pt; w: Pt; side: -1 | 1; wristSeen: boolean };

export type BodyFrame = {
  o: Pt; // between the shoulders
  u: Pt; // unit vector along the shoulders, screen left → right
  d: Pt; // unit vector down the body
  sw: number; // shoulder width in px
  hipY: number; // local y of the hips
  neckY: number; // local y of the top of the collar (negative = above the shoulders)
  arms: [Arm, Arm];
};

const VISIBLE = 0.5;

/** Build the body frame, filling in arms and hips that are out of view with a relaxed pose. */
export function bodyFrame(b: Body): BodyFrame | null {
  const L = b.shoulderL, R = b.shoulderR;
  if (L.v < VISIBLE || R.v < VISIBLE) return null;
  const sw = Math.hypot(R.x - L.x, R.y - L.y);
  if (sw < 20) return null;
  const u = { x: (R.x - L.x) / sw, y: (R.y - L.y) / sw };
  const d = { x: -u.y, y: u.x };
  const o = { x: (L.x + R.x) / 2, y: (L.y + R.y) / 2 };
  const local = (p: Pt) => ({ x: ((p.x - o.x) * u.x + (p.y - o.y) * u.y) / sw, y: ((p.x - o.x) * d.x + (p.y - o.y) * d.y) / sw });

  const hipsSeen = b.hipL.v > VISIBLE && b.hipR.v > VISIBLE;
  const hipY = hipsSeen ? Math.max(1.1, local({ x: (b.hipL.x + b.hipR.x) / 2, y: (b.hipL.y + b.hipR.y) / 2 }).y) : 1.55;

  // Collar rises most of the way to the chin, so little of the real neck shows.
  let neckY = -0.25;
  if (b.mouth.v > VISIBLE && b.nose.v > VISIBLE) {
    const m = local(b.mouth), n = local(b.nose);
    const chin = m.y + (m.y - n.y) * 1.1;
    neckY = Math.max(-0.6, Math.min(-0.1, chin * 0.62));
  }

  const arm = (s: BodyPt, e: BodyPt, w: BodyPt, side: -1 | 1): Arm => {
    const down = (p: Pt, k: number, out: number) => ({ x: p.x + d.x * k * sw + u.x * out * sw, y: p.y + d.y * k * sw + u.y * out * sw });
    const elbow = e.v > VISIBLE ? e : down(s, 0.95, side * 0.1);
    let wrist: Pt;
    if (w.v > VISIBLE && e.v > VISIBLE) wrist = w;
    else if (e.v > VISIBLE) {
      const len = Math.hypot(elbow.x - s.x, elbow.y - s.y) || 1;
      wrist = { x: elbow.x + ((elbow.x - s.x) / len) * 0.85 * sw, y: elbow.y + ((elbow.y - s.y) / len) * 0.85 * sw };
    } else wrist = down(elbow, 0.9, side * 0.04);
    return { s, e: elbow, w: wrist, side, wristSeen: w.v > VISIBLE };
  };
  return {
    o, u, d, sw, hipY, neckY,
    arms: [arm(L, b.elbowL, b.wristL, -1), arm(R, b.elbowR, b.wristR, 1)],
  };
}

/** Switch the context into the body-local frame. */
function local(c: Ctx2D, f: BodyFrame) {
  c.setTransform(f.u.x * f.sw, f.u.y * f.sw, f.d.x * f.sw, f.d.y * f.sw, f.o.x, f.o.y);
}
function screen(c: Ctx2D) {
  c.setTransform(1, 0, 0, 1, 0, 0);
}

/** Torso outline: collar, shoulders, sides tapering to the waist, then down past the hips. */
function torsoPath(c: Ctx2D, f: BodyFrame, o: { flare?: number; hem?: number; neckW?: number } = {}) {
  const flare = o.flare ?? 0, hem = f.hipY + (o.hem ?? 0.45), nw = o.neckW ?? 0.2;
  c.beginPath();
  c.moveTo(-nw, f.neckY);
  c.quadraticCurveTo(-0.45, f.neckY + 0.02, -0.6, 0.06);
  c.quadraticCurveTo(-0.66, 0.3, -0.55, 0.62);
  c.quadraticCurveTo(-0.46, f.hipY - 0.25, -0.5 - flare * 0.5, f.hipY);
  c.lineTo(-0.56 - flare, hem);
  c.lineTo(0.56 + flare, hem);
  c.lineTo(0.5 + flare * 0.5, f.hipY);
  c.quadraticCurveTo(0.46, f.hipY - 0.25, 0.55, 0.62);
  c.quadraticCurveTo(0.66, 0.3, 0.6, 0.06);
  c.quadraticCurveTo(0.45, f.neckY + 0.02, nw, f.neckY);
  c.closePath();
}

function vgrad(c: Ctx2D, stops: [number, string][], x0 = -0.6, x1 = 0.6) {
  const g = c.createLinearGradient(x0, 0, x1, 0);
  for (const [k, col] of stops) g.addColorStop(k, col);
  return g;
}

/** Side-lit cylinder shading across the torso. */
const bodyShade = (c: Ctx2D, dark: string, mid: string, light: string) =>
  vgrad(c, [[0, dark], [0.3, mid], [0.55, light], [0.8, mid], [1, dark]]);

/** Sleeves along both arms, in canvas space. */
function sleeves(c: Ctx2D, f: BodyFrame, color: string, o: { width?: number; cuff?: string; cuffW?: number; highlight?: string; rings?: string } = {}) {
  screen(c);
  const w = f.sw * (o.width ?? 0.34);
  c.lineCap = "round";
  c.lineJoin = "round";
  for (const a of f.arms) {
    // Stop the sleeve a little before the wrist so the hand stays free.
    const end = { x: a.e.x + (a.w.x - a.e.x) * 0.88, y: a.e.y + (a.w.y - a.e.y) * 0.88 };
    c.strokeStyle = color;
    c.lineWidth = w;
    c.beginPath(); c.moveTo(a.s.x, a.s.y); c.lineTo(a.e.x, a.e.y); c.lineTo(end.x, end.y); c.stroke();
    if (o.highlight) {
      c.strokeStyle = o.highlight;
      c.lineWidth = w * 0.25;
      const off = { x: -f.u.x * a.side * w * 0.18, y: -f.u.y * a.side * w * 0.18 };
      c.beginPath(); c.moveTo(a.s.x + off.x, a.s.y + off.y); c.lineTo(a.e.x + off.x, a.e.y + off.y); c.lineTo(end.x + off.x, end.y + off.y); c.stroke();
    }
    if (o.rings) {
      c.strokeStyle = o.rings;
      c.lineWidth = w * 0.08;
      for (const [p, q] of [[a.s, a.e], [a.e, end]] as const) {
        for (let k = 1; k < 4; k++) {
          const t = k / 4, cx = p.x + (q.x - p.x) * t, cy = p.y + (q.y - p.y) * t;
          const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
          const nx = -(q.y - p.y) / len, ny = (q.x - p.x) / len;
          c.beginPath(); c.moveTo(cx - nx * w * 0.5, cy - ny * w * 0.5); c.lineTo(cx + nx * w * 0.5, cy + ny * w * 0.5); c.stroke();
        }
      }
    }
    if (o.cuff && a.wristSeen) {
      const len = Math.hypot(end.x - a.e.x, end.y - a.e.y) || 1;
      const k = Math.min(1, (w * (o.cuffW ?? 0.45)) / len);
      c.strokeStyle = o.cuff;
      c.lineWidth = w * 1.02;
      c.lineCap = "butt";
      c.beginPath(); c.moveTo(end.x - (end.x - a.e.x) * k, end.y - (end.y - a.e.y) * k); c.lineTo(end.x, end.y); c.stroke();
      c.lineCap = "round";
    }
  }
}

// ------------------------------------------------------------------ costumes

function tuxedo(c: Ctx2D, f: BodyFrame) {
  sleeves(c, f, "#15151a", { cuff: "#f8fafc", highlight: "rgba(255,255,255,0.08)" });
  local(c, f);
  torsoPath(c, f);
  c.fillStyle = bodyShade(c, "#050507", "#15151a", "#2a2a33");
  c.fill();
  // Shirt front
  c.beginPath();
  c.moveTo(-0.19, f.neckY); c.lineTo(0.19, f.neckY); c.lineTo(0.0, 0.82); c.closePath();
  c.fillStyle = vgrad(c, [[0, "#d9dde3"], [0.5, "#ffffff"], [1, "#d9dde3"]], -0.19, 0.19);
  c.fill();
  c.strokeStyle = "rgba(100,116,139,0.35)";
  c.lineWidth = 0.008;
  for (const x of [-0.06, 0.06]) { c.beginPath(); c.moveTo(x, f.neckY + 0.06); c.lineTo(x * 0.3, 0.7); c.stroke(); }
  // Satin lapels
  for (const s of [-1, 1]) {
    c.beginPath();
    c.moveTo(s * 0.19, f.neckY);
    c.lineTo(s * 0.33, 0.06);
    c.lineTo(s * 0.24, 0.16);
    c.lineTo(s * 0.02, 0.84);
    c.closePath();
    c.fillStyle = vgrad(c, s < 0 ? [[0, "#000"], [1, "#3a3a46"]] : [[0, "#3a3a46"], [1, "#000"]], s * 0.33, s * 0.02);
    c.fill();
  }
  // Studs, bow tie, pocket square, jacket button
  c.fillStyle = "#111";
  for (const y of [0.22, 0.42, 0.62]) { c.beginPath(); c.arc(0, y, 0.016, 0, Math.PI * 2); c.fill(); }
  const by = f.neckY + 0.07;
  c.fillStyle = "#0a0a0a";
  c.beginPath(); c.moveTo(0, by); c.lineTo(-0.14, by - 0.06); c.lineTo(-0.14, by + 0.06); c.closePath(); c.fill();
  c.beginPath(); c.moveTo(0, by); c.lineTo(0.14, by - 0.06); c.lineTo(0.14, by + 0.06); c.closePath(); c.fill();
  c.fillStyle = "#26262e";
  c.beginPath(); c.ellipse(0, by, 0.03, 0.035, 0, 0, Math.PI * 2); c.fill();
  c.fillStyle = "#f8fafc";
  c.beginPath(); c.moveTo(-0.44, 0.36); c.lineTo(-0.3, 0.36); c.lineTo(-0.36, 0.28); c.lineTo(-0.4, 0.3); c.closePath(); c.fill();
  c.strokeStyle = "#3f3f46"; c.lineWidth = 0.01;
  c.beginPath(); c.moveTo(-0.46, 0.37); c.lineTo(-0.28, 0.37); c.stroke();
  c.fillStyle = "#26262e";
  c.beginPath(); c.arc(0.03, 0.96, 0.022, 0, Math.PI * 2); c.fill();
}

function hero(c: Ctx2D, f: BodyFrame, t: number) {
  // Cape behind everything, rippling
  local(c, f);
  c.beginPath();
  c.moveTo(-0.42, f.neckY + 0.05);
  const bottom = f.hipY + 1.2;
  for (let k = 0; k <= 12; k++) {
    const y = f.neckY + 0.05 + ((bottom - f.neckY) * k) / 12;
    c.lineTo(-0.62 - k * 0.04 + Math.sin(t * 2.2 + k * 0.7) * 0.03 * (k / 12), y);
  }
  for (let k = 12; k >= 0; k--) {
    const y = f.neckY + 0.05 + ((bottom - f.neckY) * k) / 12;
    c.lineTo(0.62 + k * 0.04 + Math.sin(t * 2.2 + k * 0.7 + 1) * 0.03 * (k / 12), y);
  }
  c.closePath();
  c.fillStyle = vgrad(c, [[0, "#7f1d1d"], [0.15, "#b91c1c"], [0.5, "#dc2626"], [0.85, "#b91c1c"], [1, "#7f1d1d"]], -1.1, 1.1);
  c.fill();
  sleeves(c, f, "#0f766e", { highlight: "rgba(255,255,255,0.12)", cuff: "#f59e0b", cuffW: 0.9 });
  local(c, f);
  torsoPath(c, f, { neckW: 0.17 });
  c.fillStyle = bodyShade(c, "#064e3b", "#0f766e", "#14b8a6");
  c.fill();
  // Muscle lines
  c.strokeStyle = "rgba(4,47,46,0.45)";
  c.lineWidth = 0.014;
  c.beginPath(); c.moveTo(-0.36, 0.5); c.quadraticCurveTo(-0.18, 0.62, 0, 0.52); c.quadraticCurveTo(0.18, 0.62, 0.36, 0.5); c.stroke();
  c.beginPath(); c.moveTo(0, 0.55); c.lineTo(0, f.hipY - 0.2); c.stroke();
  for (let k = 0; k < 3; k++) { const y = 0.75 + k * ((f.hipY - 0.95) / 3); c.beginPath(); c.moveTo(-0.16, y); c.lineTo(0.16, y); c.stroke(); }
  // Emblem: gold diamond with a lightning bolt
  c.fillStyle = "#f59e0b";
  c.strokeStyle = "#78350f";
  c.lineWidth = 0.014;
  c.beginPath(); c.moveTo(0, 0.12); c.lineTo(0.2, 0.32); c.lineTo(0, 0.52); c.lineTo(-0.2, 0.32); c.closePath(); c.fill(); c.stroke();
  c.fillStyle = "#b91c1c";
  c.beginPath(); c.moveTo(0.04, 0.17); c.lineTo(-0.07, 0.34); c.lineTo(0.0, 0.34); c.lineTo(-0.04, 0.47); c.lineTo(0.08, 0.29); c.lineTo(0.01, 0.29); c.closePath(); c.fill();
  // Belt
  c.fillStyle = "#f59e0b";
  c.fillRect(-0.52, f.hipY - 0.12, 1.04, 0.1);
  c.fillStyle = "#b45309";
  c.fillRect(-0.07, f.hipY - 0.135, 0.14, 0.13);
  // Raised cape collar
  c.fillStyle = "#991b1b";
  for (const s of [-1, 1]) {
    c.beginPath(); c.moveTo(s * 0.16, f.neckY + 0.04); c.lineTo(s * 0.4, f.neckY - 0.12); c.lineTo(s * 0.5, f.neckY + 0.12); c.closePath(); c.fill();
  }
}

function spacesuit(c: Ctx2D, f: BodyFrame, t: number) {
  sleeves(c, f, "#eef0f3", { width: 0.4, highlight: "rgba(255,255,255,0.6)", rings: "rgba(148,163,184,0.8)", cuff: "#1d4ed8", cuffW: 0.6 });
  // Blue/red arm stripes
  screen(c);
  for (const a of f.arms) {
    c.strokeStyle = "#1d4ed8";
    c.lineWidth = f.sw * 0.05;
    const p = { x: a.s.x + (a.e.x - a.s.x) * 0.35, y: a.s.y + (a.e.y - a.s.y) * 0.35 };
    c.beginPath(); c.moveTo(a.s.x, a.s.y); c.lineTo(p.x, p.y); c.stroke();
  }
  local(c, f);
  torsoPath(c, f, { neckW: 0.26, flare: 0.04 });
  c.fillStyle = bodyShade(c, "#b8bec8", "#e5e8ed", "#ffffff");
  c.fill();
  c.strokeStyle = "rgba(100,116,139,0.6)";
  c.lineWidth = 0.012;
  for (const s of [-1, 1]) { c.beginPath(); c.moveTo(s * 0.3, 0.05); c.quadraticCurveTo(s * 0.36, 0.7, s * 0.3, f.hipY + 0.4); c.stroke(); }
  c.beginPath(); c.moveTo(-0.55, f.hipY - 0.1); c.lineTo(0.55, f.hipY - 0.1); c.stroke();
  // Neck ring
  c.fillStyle = vgrad(c, [[0, "#64748b"], [0.5, "#e2e8f0"], [1, "#64748b"]], -0.32, 0.32);
  c.beginPath(); c.ellipse(0, f.neckY + 0.02, 0.32, 0.09, 0, 0, Math.PI * 2); c.fill();
  c.strokeStyle = "#1e40af"; c.lineWidth = 0.03;
  c.beginPath(); c.ellipse(0, f.neckY + 0.04, 0.3, 0.08, 0, 0.1, Math.PI - 0.1); c.stroke();
  // Chest control box with blinking lights
  c.fillStyle = "#cbd5e1";
  c.strokeStyle = "#475569";
  c.lineWidth = 0.012;
  c.beginPath(); c.roundRect(-0.21, 0.36, 0.42, 0.28, 0.03); c.fill(); c.stroke();
  const lights = ["#ef4444", "#22c55e", "#eab308", "#3b82f6"];
  lights.forEach((col, k) => {
    const on = Math.sin(t * 3 + k * 1.7) > -0.2;
    c.fillStyle = on ? col : "#475569";
    c.beginPath(); c.arc(-0.13 + k * 0.087, 0.44, 0.025, 0, Math.PI * 2); c.fill();
  });
  c.fillStyle = "#334155";
  for (let k = 0; k < 3; k++) c.fillRect(-0.15, 0.51 + k * 0.035, 0.3, 0.015);
  // Hoses from the box to the sides
  c.strokeStyle = "#1e40af";
  c.lineWidth = 0.035;
  c.beginPath(); c.moveTo(-0.21, 0.55); c.quadraticCurveTo(-0.4, 0.62, -0.42, 0.85); c.stroke();
  c.strokeStyle = "#dc2626";
  c.beginPath(); c.moveTo(0.21, 0.55); c.quadraticCurveTo(0.4, 0.62, 0.42, 0.85); c.stroke();
  // Mission patch (generic)
  c.fillStyle = "#1e3a8a";
  c.beginPath(); c.arc(-0.38, 0.22, 0.08, 0, Math.PI * 2); c.fill();
  c.strokeStyle = "#f8fafc"; c.lineWidth = 0.012; c.stroke();
  c.fillStyle = "#fde047";
  star(c, -0.38, 0.22, 0.045);
}

function star(c: Ctx2D, x: number, y: number, r: number) {
  c.beginPath();
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 5, rr = k % 2 ? r * 0.45 : r;
    c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  c.closePath();
  c.fill();
}

let mailPattern: CanvasPattern | null = null;
function chainmail(c: Ctx2D) {
  if (!mailPattern) {
    const p = document.createElement("canvas");
    p.width = p.height = 12;
    const x = p.getContext("2d")!;
    x.fillStyle = "#4b5563";
    x.fillRect(0, 0, 12, 12);
    x.strokeStyle = "#cbd5e1";
    x.lineWidth = 1.5;
    for (const [cx, cy] of [[3, 3], [9, 3], [6, 9], [0, 9], [12, 9]]) { x.beginPath(); x.arc(cx, cy, 3, 0, Math.PI * 2); x.stroke(); }
    mailPattern = c.createPattern(p, "repeat");
  }
  return mailPattern ?? "#6b7280";
}

function knight(c: Ctx2D, f: BodyFrame) {
  sleeves(c, f, "#6b7280", { width: 0.36 });
  screen(c);
  c.lineCap = "round";
  for (const a of f.arms) {
    c.strokeStyle = chainmail(c);
    c.lineWidth = f.sw * 0.3;
    const end = { x: a.e.x + (a.w.x - a.e.x) * 0.88, y: a.e.y + (a.w.y - a.e.y) * 0.88 };
    c.beginPath(); c.moveTo(a.s.x, a.s.y); c.lineTo(a.e.x, a.e.y); c.lineTo(end.x, end.y); c.stroke();
    // Elbow cop
    c.fillStyle = "#cbd5e1";
    c.beginPath(); c.arc(a.e.x, a.e.y, f.sw * 0.12, 0, Math.PI * 2); c.fill();
    c.strokeStyle = "#475569"; c.lineWidth = f.sw * 0.015; c.stroke();
  }
  local(c, f);
  // Mail skirt below the breastplate
  torsoPath(c, f, { neckW: 0.22, flare: 0.06, hem: 0.6 });
  c.fillStyle = "#4b5563";
  c.fill();
  // Tabard
  c.beginPath();
  c.moveTo(-0.34, 0.1); c.lineTo(0.34, 0.1); c.lineTo(0.38, f.hipY + 0.6); c.lineTo(-0.38, f.hipY + 0.6); c.closePath();
  c.fillStyle = vgrad(c, [[0, "#1e3a8a"], [0.5, "#2563eb"], [1, "#1e3a8a"]], -0.38, 0.38);
  c.fill();
  c.fillStyle = "#facc15";
  c.fillRect(-0.035, 0.18, 0.07, f.hipY + 0.3);
  c.fillRect(-0.26, 0.42, 0.52, 0.07);
  // Breastplate
  c.beginPath();
  c.moveTo(-0.42, 0.12); c.quadraticCurveTo(0, 0.02, 0.42, 0.12); c.quadraticCurveTo(0.46, 0.55, 0.3, 0.8); c.quadraticCurveTo(0, 0.9, -0.3, 0.8); c.quadraticCurveTo(-0.46, 0.55, -0.42, 0.12);
  c.fillStyle = vgrad(c, [[0, "#64748b"], [0.35, "#e2e8f0"], [0.5, "#f8fafc"], [0.65, "#cbd5e1"], [1, "#475569"]], -0.46, 0.46);
  c.fill();
  c.strokeStyle = "#334155"; c.lineWidth = 0.014; c.stroke();
  c.beginPath(); c.moveTo(0, 0.06); c.lineTo(0, 0.86); c.strokeStyle = "rgba(51,65,85,0.6)"; c.stroke();
  // Gorget and pauldrons
  c.fillStyle = vgrad(c, [[0, "#64748b"], [0.5, "#e2e8f0"], [1, "#64748b"]], -0.3, 0.3);
  c.beginPath(); c.ellipse(0, f.neckY + 0.06, 0.3, 0.11, 0, 0, Math.PI * 2); c.fill();
  c.strokeStyle = "#334155"; c.stroke();
  for (const s of [-1, 1]) {
    for (let k = 2; k >= 0; k--) {
      c.beginPath();
      c.ellipse(s * (0.55 + k * 0.03), 0.05 + k * 0.1, 0.22 - k * 0.02, 0.16, s * 0.4, Math.PI, Math.PI * 2);
      c.ellipse(s * (0.55 + k * 0.03), 0.05 + k * 0.1, 0.22 - k * 0.02, 0.08, s * 0.4, 0, Math.PI);
      c.fillStyle = vgrad(c, [[0, "#475569"], [0.5, "#e2e8f0"], [1, "#475569"]], s * 0.33, s * 0.8);
      c.fill();
      c.strokeStyle = "#334155"; c.lineWidth = 0.012; c.stroke();
    }
  }
  // Belt
  c.fillStyle = "#3f2a14";
  c.fillRect(-0.52, f.hipY - 0.06, 1.04, 0.08);
  c.fillStyle = "#facc15";
  c.fillRect(-0.05, f.hipY - 0.075, 0.1, 0.11);
}

function royal(c: Ctx2D, f: BodyFrame) {
  sleeves(c, f, "#5b21b6", { width: 0.42, highlight: "rgba(255,255,255,0.1)", cuff: "#f8fafc", cuffW: 0.7 });
  local(c, f);
  torsoPath(c, f, { flare: 0.25, hem: 0.9, neckW: 0.18 });
  c.fillStyle = bodyShade(c, "#2e1065", "#5b21b6", "#7c3aed");
  c.fill();
  // Gold-trimmed front opening
  c.fillStyle = "#fbbf24";
  for (const s of [-1, 1]) {
    c.beginPath(); c.moveTo(s * 0.05, 0.15); c.lineTo(s * 0.12, 0.15); c.lineTo(s * 0.2, f.hipY + 0.9); c.lineTo(s * 0.11, f.hipY + 0.9); c.closePath(); c.fill();
  }
  // Ermine collar across the shoulders
  c.beginPath();
  c.moveTo(-0.66, 0.08);
  c.quadraticCurveTo(-0.5, f.neckY - 0.05, 0, f.neckY - 0.02);
  c.quadraticCurveTo(0.5, f.neckY - 0.05, 0.66, 0.08);
  c.quadraticCurveTo(0.6, 0.42, 0.32, 0.4);
  c.quadraticCurveTo(0, 0.5, -0.32, 0.4);
  c.quadraticCurveTo(-0.6, 0.42, -0.66, 0.08);
  c.fillStyle = vgrad(c, [[0, "#d6d3d1"], [0.5, "#ffffff"], [1, "#d6d3d1"]], -0.66, 0.66);
  c.fill();
  c.fillStyle = "#111";
  for (let k = 0; k < 14; k++) {
    const x = -0.52 + (k % 7) * 0.17 + (k > 6 ? 0.08 : 0), y = (k > 6 ? 0.28 : 0.12) + Math.abs(x) * 0.05;
    c.beginPath(); c.moveTo(x, y - 0.03); c.lineTo(x + 0.015, y + 0.03); c.lineTo(x - 0.015, y + 0.03); c.closePath(); c.fill();
  }
  // Gold chain and medallion
  c.strokeStyle = "#f59e0b";
  c.lineWidth = 0.022;
  c.setLineDash([0.03, 0.015]);
  c.beginPath(); c.moveTo(-0.4, 0.3); c.quadraticCurveTo(0, 0.85, 0.4, 0.3); c.stroke();
  c.setLineDash([]);
  c.fillStyle = vgrad(c, [[0, "#b45309"], [0.5, "#fde68a"], [1, "#b45309"]], -0.09, 0.09);
  c.beginPath(); c.arc(0, 0.6, 0.09, 0, Math.PI * 2); c.fill();
  c.fillStyle = "#dc2626";
  c.beginPath(); c.arc(0, 0.6, 0.04, 0, Math.PI * 2); c.fill();
}

export const COSTUMES: Costume[] = [
  { id: "tuxedo", name: "Tuxedo", emoji: "🤵", draw: tuxedo },
  { id: "hero", name: "Hero", emoji: "🦸", draw: hero },
  { id: "spacesuit", name: "Space Suit", emoji: "🚀", draw: spacesuit },
  { id: "knight", name: "Knight", emoji: "🛡️", draw: knight },
  { id: "royal", name: "Royal Robe", emoji: "👑", draw: royal },
  { id: "none", name: "No costume", emoji: "🚫" },
];

export const COSTUMES_BY_ID = new Map(COSTUMES.map((c) => [c.id, c]));

/** Draws the selected costume on every tracked body, smoothing landmark jitter between frames. */
export class CostumeLayer {
  readonly canvas = document.createElement("canvas");
  private ctx = this.canvas.getContext("2d")!;
  private prev: Body[] = [];

  render(costume: Costume, bodies: Body[], w: number, h: number, t: number): boolean {
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    const c = this.ctx;
    screen(c);
    c.clearRect(0, 0, w, h);
    if (!costume.draw) return false;
    const smoothed = bodies.map((b, i) => smooth(this.prev[i], b));
    this.prev = smoothed;
    let drew = false;
    for (const b of smoothed) {
      const f = bodyFrame(b);
      if (!f) continue;
      c.save();
      costume.draw(c, f, t);
      c.restore();
      drew = true;
    }
    screen(c);
    return drew;
  }
}

function smooth(a: Body | undefined, b: Body): Body {
  if (!a) return b;
  const out = {} as Body;
  for (const k of Object.keys(b) as (keyof Body)[]) {
    const p = a[k], q = b[k];
    const jump = Math.hypot(p.x - q.x, p.y - q.y);
    const s = jump > 80 ? 1 : 0.55; // follow big moves at once, steady small jitter
    out[k] = { x: p.x + (q.x - p.x) * s, y: p.y + (q.y - p.y) * s, v: q.v };
  }
  return out;
}
