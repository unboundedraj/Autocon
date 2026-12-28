// Gesture-triggered effects. Hands come from MediaPipe's gesture recogniser; each recognised
// gesture plays a short, layered animation drawn into two canvases (canvas space, mirrored):
//   behind – composited behind the person via the segmentation mask (hearts, fireworks, storm, smoke)
//   front  – composited over everything, before the colour filter (lasers, confetti, flashes, aura)
import type { Face, Hand, Pt } from "./vision";

export type FxKind = "hearts" | "lasers" | "confetti" | "fireworks" | "lightning" | "shadow" | "rain" | "fire" | "sparkle" | "orb" | "bang";

export const GESTURE_GUIDE: { kind: FxKind; emoji: string; gesture: string; effect: string }[] = [
  { kind: "hearts", emoji: "🫶", gesture: "Heart with both hands", effect: "Hearts float up behind you" },
  { kind: "lasers", emoji: "✊", gesture: "Make a fist", effect: "Laser eyes" },
  { kind: "confetti", emoji: "✌️", gesture: "Peace sign", effect: "Confetti shower" },
  { kind: "fireworks", emoji: "👍", gesture: "Thumbs up", effect: "Fireworks behind you" },
  { kind: "lightning", emoji: "☝️", gesture: "Point up", effect: "Lightning storm" },
  { kind: "shadow", emoji: "✋", gesture: "Open palm, held", effect: "Shadow possession" },
  { kind: "orb", emoji: "🤲", gesture: "Palms facing, hands apart", effect: "Energy orb between your hands" },
  { kind: "fire", emoji: "🤘", gesture: "Rock on", effect: "Flames rise behind you" },
  { kind: "sparkle", emoji: "👌", gesture: "OK sign", effect: "Sparkles and a halo" },
  { kind: "bang", emoji: "👉", gesture: "Finger gun", effect: "Bang!" },
  { kind: "rain", emoji: "👎", gesture: "Thumbs down", effect: "Rain cloud over your head" },
];

export const FX_TITLE: Record<FxKind, string> = {
  hearts: "Hearts!",
  lasers: "Laser eyes!",
  confetti: "Confetti!",
  fireworks: "Fireworks!",
  lightning: "Lightning storm!",
  shadow: "Possessed…",
  rain: "Gloomy…",
  fire: "Rock on!",
  sparkle: "Perfect!",
  orb: "Power up!",
  bang: "Bang!",
};

const DURATION: Record<FxKind, number> = {
  hearts: 4, lasers: 2.6, confetti: 3.5, fireworks: 4, lightning: 3.2, shadow: 3.8,
  rain: 3.8, fire: 3.8, sparkle: 3, orb: 0.4, bang: 1.3,
};
const CANNED: Record<string, { kind: FxKind; hold: number; min: number }> = {
  Closed_Fist: { kind: "lasers", hold: 5, min: 0.6 },
  Victory: { kind: "confetti", hold: 5, min: 0.6 },
  Thumb_Up: { kind: "fireworks", hold: 5, min: 0.6 },
  Pointing_Up: { kind: "lightning", hold: 5, min: 0.6 },
  Open_Palm: { kind: "shadow", hold: 12, min: 0.7 },
  Thumb_Down: { kind: "rain", hold: 5, min: 0.6 },
  ILoveYou: { kind: "fire", hold: 5, min: 0.6 },
};

/** Hand size: wrist to the middle finger's base knuckle. */
const handSize = (h: Hand) => dist(h.pts[0], h.pts[9]);
/** Finger states from landmark geometry (MediaPipe hand topology). */
function fingers(h: Hand) {
  const w = h.pts[0], s = handSize(h);
  const ext = (tip: number, pip: number) => dist(h.pts[tip], w) > dist(h.pts[pip], w) * 1.12;
  return {
    index: ext(8, 6), middle: ext(12, 10), ring: ext(16, 14), pinky: ext(20, 18),
    thumb: dist(h.pts[4], h.pts[9]) > s * 0.75 && dist(h.pts[4], h.pts[5]) > s * 0.45,
  };
}

type P = {
  x: number; y: number; vx: number; vy: number;
  age: number; life: number; size: number;
  rot: number; vr: number; hue: number; kind: number; px: number; py: number;
  /** Drawn in front of the person instead of behind. */
  front?: boolean;
};

type Bolt = { pts: Pt[]; branches: Pt[][]; born: number };
type Rocket = { x: number; y: number; vy: number; ty: number; hue: number; launch: number; done: boolean };

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const easeOutBack = (t: number) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Smooth on/off envelope for an effect that started at `t0` and lasts `d` seconds. */
const envelope = (t: number, t0: number, d: number, fadeIn = 0.2, fadeOut = 0.45) =>
  clamp01((t - t0) / fadeIn) * clamp01((t0 + d - t) / fadeOut);

function heartPath(c: CanvasRenderingContext2D, x: number, y: number, s: number) {
  c.beginPath();
  c.moveTo(x, y + s * 0.35);
  c.bezierCurveTo(x - s * 0.1, y + s * 0.2, x - s * 0.55, y + s * 0.05, x - s * 0.5, y - s * 0.22);
  c.bezierCurveTo(x - s * 0.45, y - s * 0.5, x - s * 0.08, y - s * 0.5, x, y - s * 0.22);
  c.bezierCurveTo(x + s * 0.08, y - s * 0.5, x + s * 0.45, y - s * 0.5, x + s * 0.5, y - s * 0.22);
  c.bezierCurveTo(x + s * 0.55, y + s * 0.05, x + s * 0.1, y + s * 0.2, x, y + s * 0.35);
  c.closePath();
}

/** Pre-rendered glossy heart sprites (drawn once, stamped many times). */
function heartSprites(): HTMLCanvasElement[] {
  const palettes: [string, string, string][] = [
    ["#ff8fab", "#ff1f5a", "#a3002f"],
    ["#ffb3c7", "#ff4d8d", "#b0125b"],
    ["#ff9e9e", "#ef233c", "#8d0801"],
    ["#f5b8ff", "#d946ef", "#7e1491"],
  ];
  return palettes.map(([light, mid, dark]) => {
    const c = document.createElement("canvas");
    c.width = c.height = 160;
    const x = c.getContext("2d")!;
    x.shadowColor = mid;
    x.shadowBlur = 22;
    const g = x.createRadialGradient(62, 58, 6, 80, 82, 80);
    g.addColorStop(0, light);
    g.addColorStop(0.45, mid);
    g.addColorStop(1, dark);
    x.fillStyle = g;
    heartPath(x, 80, 86, 120);
    x.fill();
    x.shadowBlur = 0;
    // Glossy highlight
    const hg = x.createRadialGradient(56, 52, 2, 56, 52, 26);
    hg.addColorStop(0, "rgba(255,255,255,0.9)");
    hg.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = hg;
    x.beginPath(); x.ellipse(56, 54, 22, 14, -0.6, 0, Math.PI * 2); x.fill();
    return c;
  });
}

/** Soft round sprite for glows, smoke and embers. */
function softSprite(color: string, size = 128) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const x = c.getContext("2d")!;
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, color);
  g.addColorStop(1, "rgba(0,0,0,0)");
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  return c;
}

/** Jagged lightning via midpoint displacement. */
function boltPath(a: Pt, b: Pt, rough: number, depth: number): Pt[] {
  if (depth === 0) return [a, b];
  const m = { x: (a.x + b.x) / 2 + rand(-rough, rough), y: (a.y + b.y) / 2 + rand(-rough, rough) * 0.3 };
  return [...boltPath(a, m, rough / 2, depth - 1).slice(0, -1), ...boltPath(m, b, rough / 2, depth - 1)];
}

export class GestureFx {
  readonly behind = document.createElement("canvas");
  readonly front = document.createElement("canvas");
  private bc = this.behind.getContext("2d")!;
  private fc = this.front.getContext("2d")!;
  private active = new Map<FxKind, { t0: number; origin: Pt; burst?: boolean }>();
  /** True on an effect's first drawn frame (one-off bursts spawn then, however late that frame is). */
  private first = false;
  private cooldown = new Map<FxKind, number>();
  private holds = new Map<string, number>();
  private heartHold = 0;
  private parts: Record<FxKind, P[]> = { hearts: [], lasers: [], confetti: [], fireworks: [], lightning: [], shadow: [], rain: [], fire: [], sparkle: [], orb: [], bang: [] };
  private rockets: Rocket[] = [];
  private orb: { t0: number; last: number; a: Pt; b: Pt; tips: Pt[] } | null = null;
  private customHold = new Map<string, number>();
  private gunTip: { tip: Pt; dir: Pt } | null = null;
  private bolts: Bolt[] = [];
  private flash = 0;
  private lastT = 0;
  private hearts = heartSprites();
  private ember = softSprite("rgba(255,140,40,1)", 64);
  private smoke = softSprite("rgba(25,0,35,0.55)");
  private redGlow = softSprite("rgba(255,30,30,1)");
  private cyanGlow = softSprite("rgba(90,220,255,1)");
  private flame = (() => {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const x = c.getContext("2d")!;
    const g = x.createRadialGradient(64, 76, 4, 64, 64, 64);
    g.addColorStop(0, "rgba(255,250,200,1)");
    g.addColorStop(0.25, "rgba(255,200,60,0.95)");
    g.addColorStop(0.55, "rgba(255,90,10,0.6)");
    g.addColorStop(1, "rgba(120,10,0,0)");
    x.fillStyle = g;
    x.fillRect(0, 0, 128, 128);
    return c;
  })();
  private cloud = (() => {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 256;
    const x = c.getContext("2d")!;
    for (const [cx, cy, r, col] of [[150, 150, 80, "#4b5563"], [250, 110, 105, "#525b69"], [350, 150, 85, "#4b5563"], [210, 170, 70, "#3f4652"], [300, 175, 70, "#3f4652"]] as const) {
      const g = x.createRadialGradient(cx - r * 0.3, cy - r * 0.4, r * 0.1, cx, cy, r);
      g.addColorStop(0, "#9aa3b2");
      g.addColorStop(0.55, col);
      g.addColorStop(1, "rgba(40,45,55,0)");
      x.fillStyle = g;
      x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fill();
    }
    return c;
  })();
  private star = (() => {
    const c = document.createElement("canvas");
    c.width = c.height = 96;
    const x = c.getContext("2d")!;
    const g = x.createRadialGradient(48, 48, 0, 48, 48, 48);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.2, "rgba(255,240,180,0.9)");
    g.addColorStop(1, "rgba(255,200,80,0)");
    x.fillStyle = g;
    x.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4, r = k % 2 ? 9 : 48;
      x.lineTo(48 + Math.cos(a) * r, 48 + Math.sin(a) * r);
    }
    x.closePath();
    x.fill();
    return c;
  })();
  /** Called once when an effect starts (for a toast or haptics). */
  onTrigger?: (kind: FxKind) => void;

  get busy() {
    return this.active.size > 0 || !!this.orb;
  }

  /** True while an effect is drawn behind the person (the renderer then needs the segmentation mask). */
  get needsMask() {
    return ["hearts", "fireworks", "lightning", "shadow", "fire"].some((k) => this.active.has(k as FxKind));
  }

  /** Start an effect directly (also used by tests and the help sheet). */
  trigger(kind: FxKind, t: number, origin: Pt) {
    if (kind === "orb") {
      // Manual trigger (tests): an orb between two points either side of `origin`.
      this.orb = { t0: t, last: t + 4, a: { x: origin.x - 120, y: origin.y }, b: { x: origin.x + 120, y: origin.y }, tips: [] };
      this.onTrigger?.("orb");
      return;
    }
    if (kind === "bang" && !this.gunTip) this.gunTip = { tip: origin, dir: { x: -0.7, y: -0.7 } };
    if (this.active.has(kind) || (this.cooldown.get(kind) ?? 0) > t) return;
    this.active.set(kind, { t0: t, origin });
    this.parts[kind] = [];
    if (kind === "fireworks") this.rockets = [];
    if (kind === "lightning") this.bolts = [];
    this.onTrigger?.(kind);
  }

  private detect(hands: Hand[], t: number, W: number, H: number) {
    // Two-hand heart: thumb tips together below, index tips together above, hollow in between.
    let heart: Pt | null = null;
    if (hands.length >= 2) {
      const [a, b] = hands;
      const size = (dist(a.pts[0], a.pts[9]) + dist(b.pts[0], b.pts[9])) / 2;
      const thumbs = dist(a.pts[4], b.pts[4]), index = dist(a.pts[8], b.pts[8]);
      const top = { x: (a.pts[8].x + b.pts[8].x) / 2, y: (a.pts[8].y + b.pts[8].y) / 2 };
      const bottom = { x: (a.pts[4].x + b.pts[4].x) / 2, y: (a.pts[4].y + b.pts[4].y) / 2 };
      if (thumbs < size * 0.7 && index < size * 0.7 && top.y < bottom.y && dist(top, bottom) > size * 0.45) {
        heart = { x: (top.x + bottom.x) / 2, y: (top.y + bottom.y) / 2 };
      }
    }
    this.heartHold = heart ? this.heartHold + 1 : 0;
    if (heart && this.heartHold >= 4) {
      this.trigger("hearts", t, heart);
      this.holds.clear();
      return;
    }
    // Energy orb: both hands open with palms facing each other, a little apart. Lasts while held.
    if (hands.length >= 2) {
      const [a, b] = hands;
      const fa = fingers(a), fb = fingers(b);
      const open = (f: ReturnType<typeof fingers>) => [f.index, f.middle, f.ring, f.pinky].filter(Boolean).length >= 3;
      const size = (handSize(a) + handSize(b)) / 2;
      const d = dist(a.pts[9], b.pts[9]);
      if (open(fa) && open(fb) && d > size * 0.9 && d < size * 3.4 && Math.abs(a.pts[9].y - b.pts[9].y) < size * 1.3) {
        if (!this.orb) {
          this.orb = { t0: t, last: t, a: a.pts[9], b: b.pts[9], tips: [] };
          this.onTrigger?.("orb");
        }
        this.orb.last = t;
        this.orb.a = a.pts[9];
        this.orb.b = b.pts[9];
        this.orb.tips = [a.pts[8], a.pts[12], b.pts[8], b.pts[12]];
        this.holds.clear();
        return;
      }
    }
    // Single-hand custom shapes: OK sign, finger gun, rock-on horns
    const custom: [string, FxKind, (h: Hand, f: ReturnType<typeof fingers>) => boolean][] = [
      ["ok", "sparkle", (h, f) => dist(h.pts[4], h.pts[8]) < handSize(h) * 0.3 && f.middle && f.ring && f.pinky],
      ["gun", "bang", (_h, f) => f.index && f.thumb && !f.middle && !f.ring && !f.pinky],
      ["horns", "fire", (_h, f) => f.index && f.pinky && !f.middle && !f.ring],
    ];
    for (const [name, kind, test] of custom) {
      const hand = hands.find((h) => test(h, fingers(h)));
      const n = hand ? (this.customHold.get(name) ?? 0) + 1 : 0;
      this.customHold.set(name, n);
      if (hand && n >= 5) {
        if (kind === "bang") {
          const tip = hand.pts[8], base = hand.pts[5];
          const len = dist(tip, base) || 1;
          this.gunTip = { tip, dir: { x: (tip.x - base.x) / len, y: (tip.y - base.y) / len } };
        }
        this.trigger(kind, t, hand.pts[9]);
        this.customHold.set(name, 0);
      }
      if (hand) {
        this.holds.clear(); // a custom shape beats the canned guess (e.g. finger gun vs point up)
        return;
      }
    }
    for (const [name, rule] of Object.entries(CANNED)) {
      const hand = hands.find((h) => h.gesture === name && h.score >= rule.min);
      const n = hand && !heart ? (this.holds.get(name) ?? 0) + 1 : 0;
      this.holds.set(name, n);
      if (hand && n >= rule.hold) {
        const c = hand.pts[9];
        this.trigger(rule.kind, t, { x: Math.min(W, Math.max(0, c.x)), y: Math.min(H, Math.max(0, c.y)) });
        this.holds.set(name, 0);
      }
    }
  }

  /** Advance and draw. Returns which layers have content this frame. */
  update(hands: Hand[], faces: Face[], W: number, H: number, t: number): { behind: boolean; front: boolean } {
    for (const cv of [this.behind, this.front]) if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const dt = Math.min(0.05, Math.max(0, t - this.lastT));
    this.lastT = t;
    this.detect(hands, t, W, H);

    const bc = this.bc, fc = this.fc;
    bc.clearRect(0, 0, W, H);
    fc.clearRect(0, 0, W, H);
    let behind = false, front = false;
    const k = H / 900; // scale effects with the canvas

    for (const [kind, s] of [...this.active]) {
      const age = t - s.t0;
      const d = DURATION[kind];
      if (age > d + 1.5 && !this.parts[kind].length) {
        this.active.delete(kind);
        this.cooldown.set(kind, t + 0.8);
        continue;
      }
      const spawning = age < d;
      const env = envelope(t, s.t0, d);
      this.first = !s.burst;
      s.burst = true;
      switch (kind) {
        case "hearts": {
          const r = this.drawHearts(bc, fc, s.origin, spawning, dt, W, H, k);
          behind = behind || r.behind; front = front || r.front;
          break;
        }
        case "lasers": front = this.drawLasers(fc, faces, t, env, dt, W, H, k) || front; break;
        case "confetti": front = this.drawConfetti(fc, s.origin, age, spawning, dt, W, H, k) || front; break;
        case "fireworks": behind = this.drawFireworks(bc, age, spawning, dt, W, H, k) || behind; break;
        case "lightning": {
          const r = this.drawLightning(bc, fc, age, spawning, env, W, H, k);
          behind = behind || r; front = front || this.flash > 0.01;
          break;
        }
        case "shadow": {
          this.drawShadow(bc, fc, faces, t, env, spawning, dt, W, H, k);
          behind = true; front = true;
          break;
        }
        case "rain": front = this.drawRain(fc, faces, t, env, spawning, dt, W, H, k) || front; break;
        case "fire": {
          this.drawFire(bc, fc, t, env, spawning, dt, W, H, k);
          behind = true; front = true;
          break;
        }
        case "sparkle": front = this.drawSparkle(fc, faces, s.origin, t, env, spawning, dt, W, H, k) || front; break;
        case "bang": front = this.drawBang(fc, age, dt, k) || front; break;
      }
    }
    if (this.orb) {
      if (t - this.orb.last > DURATION.orb) this.orb = null;
      else { this.drawOrb(fc, t, W, H, k); front = true; }
    }
    return { behind, front };
  }

  // ------------------------------------------------------------------ hearts

  private drawHearts(bc: CanvasRenderingContext2D, fc: CanvasRenderingContext2D, o: Pt, spawning: boolean, dt: number, W: number, H: number, k: number) {
    const list = this.parts.hearts;
    if (spawning) {
      // A burst that pops out of your hands (in front), then a stream rising behind you.
      if (this.first) for (let i = 0; i < 12; i++) list.push({ ...this.heart(o.x, o.y, rand(-Math.PI, 0), rand(80, 260) * k, k), front: true, life: rand(0.8, 1.3) });
      // Background stream: appears all over the scene (the person mask hides the ones behind you).
      if (Math.random() < 14 * dt) list.push({ ...this.heart(rand(0, W), rand(H * 0.1, H * 1.05), -Math.PI / 2, rand(60, 160) * k, k), size: rand(50, 130) * k });
    }
    let any = { behind: false, front: false };
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.age += dt;
      if (p.age > p.life || p.y < -100 * k) { list.splice(i, 1); continue; }
      const c = p.front ? fc : bc;
      any = p.front ? { ...any, front: true } : { ...any, behind: true };
      p.vx *= 0.97;
      p.vy = p.vy * 0.97 - 40 * k * dt;
      p.x += (p.vx + Math.sin(p.age * 3 + p.hue) * 40 * k) * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      const pop = easeOutBack(Math.min(1, p.age / 0.35));
      const fade = clamp01((p.life - p.age) / 0.6);
      const s = p.size * pop;
      c.globalAlpha = fade;
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      c.drawImage(this.hearts[p.kind], -s / 2, -s / 2, s, s);
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
    }
    return any;
  }

  private heart(x: number, y: number, ang: number, speed: number, k: number): P {
    return {
      x, y, px: x, py: y, vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed,
      age: 0, life: rand(2.2, 3.6), size: rand(40, 110) * k, rot: rand(-0.4, 0.4), vr: rand(-0.8, 0.8),
      hue: rand(0, 6), kind: Math.floor(rand(0, 4)),
    };
  }

  // ------------------------------------------------------------------ lasers

  private drawLasers(c: CanvasRenderingContext2D, faces: Face[], t: number, env: number, dt: number, W: number, H: number, k: number) {
    const sparks = this.parts.lasers;
    if (!faces.length && !sparks.length) return false;
    c.save();
    c.globalCompositeOperation = "lighter";
    const reach = Math.hypot(W, H) * 1.2;
    for (const f of faces) {
      const mid = { x: (f.eyeL.x + f.eyeR.x) / 2, y: (f.eyeL.y + f.eyeR.y) / 2 };
      // Beams follow where the head points: frontal = slightly outward and down.
      const yaw = (f.nose.x - mid.x) / Math.max(1, f.width);
      const pitch = (f.nose.y - mid.y) / Math.max(1, f.width) - 0.32;
      const ew = f.width * 0.13;
      for (const [eye, side] of [[f.eyeL, -1], [f.eyeR, 1]] as const) {
        let dx = yaw * 4 + side * 0.55, dy = 0.28 + pitch * 2.5;
        const n = Math.hypot(dx, dy) || 1;
        dx /= n; dy /= n;
        const end = { x: eye.x + dx * reach, y: eye.y + dy * reach };
        const flick = 0.85 + Math.random() * 0.3;
        const layers: [string, number][] = [
          ["rgba(255,0,30,0.18)", ew * 2.6],
          ["rgba(255,20,40,0.35)", ew * 1.4],
          ["rgba(255,80,90,0.7)", ew * 0.6],
          ["rgba(255,235,235,0.95)", ew * 0.22],
        ];
        c.lineCap = "round";
        for (const [col, w] of layers) {
          c.strokeStyle = col;
          c.globalAlpha = env;
          c.lineWidth = w * flick * (0.4 + env * 0.6);
          c.beginPath(); c.moveTo(eye.x, eye.y); c.lineTo(end.x, end.y); c.stroke();
        }
        // Eye flare
        const fr = ew * (3.5 + Math.sin(t * 40) * 0.4) * env;
        c.globalAlpha = env;
        c.drawImage(this.redGlow, eye.x - fr, eye.y - fr, fr * 2, fr * 2);
        c.drawImage(this.ember, eye.x - fr * 0.35, eye.y - fr * 0.35, fr * 0.7, fr * 0.7);
        // Sparks shed along the beam
        if (env > 0.5) for (let i = 0; i < 3; i++) {
          const along = rand(0.05, 0.6) * Math.min(reach, W);
          const sx = eye.x + dx * along, sy = eye.y + dy * along;
          sparks.push({ x: sx, y: sy, px: sx, py: sy, vx: rand(-160, 160) * k + dx * 200 * k, vy: rand(-160, 120) * k + dy * 200 * k, age: 0, life: rand(0.25, 0.6), size: rand(2, 5) * k, rot: 0, vr: 0, hue: 0, kind: 0 });
        }
      }
    }
    // Faint red wash over the scene
    c.globalCompositeOperation = "source-over";
    c.globalAlpha = 0.08 * env;
    c.fillStyle = "#ff0022";
    c.fillRect(0, 0, W, H);
    c.globalCompositeOperation = "lighter";
    for (let i = sparks.length - 1; i >= 0; i--) {
      const p = sparks[i];
      p.age += dt;
      if (p.age > p.life) { sparks.splice(i, 1); continue; }
      p.px = p.x; p.py = p.y;
      p.vy += 500 * k * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      c.globalAlpha = 1 - p.age / p.life;
      c.strokeStyle = "#ffb199";
      c.lineWidth = p.size;
      c.beginPath(); c.moveTo(p.px, p.py); c.lineTo(p.x, p.y); c.stroke();
    }
    c.restore();
    return true;
  }

  // ------------------------------------------------------------------ confetti

  private drawConfetti(c: CanvasRenderingContext2D, o: Pt, age: number, spawning: boolean, dt: number, W: number, H: number, k: number) {
    const list = this.parts.confetti;
    const colors = [0, 45, 140, 200, 280, 330];
    if (spawning) {
      if (this.first) for (let i = 0; i < 90; i++) {
        const a = rand(-Math.PI * 0.95, -Math.PI * 0.05), v = rand(300, 900) * k;
        list.push(this.piece(o.x, o.y, Math.cos(a) * v, Math.sin(a) * v, colors, k));
      }
      if (age < 2.5) for (let i = 0; i < 120 * dt; i++) list.push(this.piece(rand(0, W), -20 * k, rand(-40, 40) * k, rand(60, 200) * k, colors, k));
    }
    c.save();
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.age += dt;
      if (p.age > p.life || p.y > H + 40 * k) { list.splice(i, 1); continue; }
      p.vx *= 0.985;
      p.vy = p.vy * 0.985 + 520 * k * dt;
      p.vy = Math.min(p.vy, 260 * k);
      p.x += (p.vx + Math.sin(p.age * 5 + p.hue) * 60 * k) * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      const flip = Math.cos(p.age * 9 + p.hue);
      c.globalAlpha = clamp01((p.life - p.age) / 0.5);
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      c.scale(1, flip);
      c.fillStyle = `hsl(${p.kind} 90% ${55 + flip * 15}%)`;
      c.fillRect(-p.size, -p.size * 0.45, p.size * 2, p.size * 0.9);
      c.setTransform(1, 0, 0, 1, 0, 0);
    }
    c.restore();
    return list.length > 0;
  }

  private piece(x: number, y: number, vx: number, vy: number, colors: number[], k: number): P {
    return { x, y, px: x, py: y, vx, vy, age: 0, life: rand(2.5, 4), size: rand(5, 10) * k, rot: rand(0, 6), vr: rand(-8, 8), hue: rand(0, 6), kind: colors[Math.floor(rand(0, colors.length))] };
  }

  // ------------------------------------------------------------------ fireworks

  private drawFireworks(c: CanvasRenderingContext2D, age: number, spawning: boolean, dt: number, W: number, H: number, k: number) {
    const sparks = this.parts.fireworks;
    if (spawning && this.rockets.length < 7 && age > this.rockets.length * 0.5) {
      this.rockets.push({ x: rand(W * 0.1, W * 0.9), y: H + 10, vy: -rand(900, 1200) * k, ty: rand(H * 0.12, H * 0.42), hue: rand(0, 360), launch: age, done: false });
    }
    c.save();
    c.globalCompositeOperation = "lighter";
    for (const r of this.rockets) {
      if (r.done) continue;
      const py = r.y;
      r.y += r.vy * dt;
      c.strokeStyle = "rgba(255,220,180,0.9)";
      c.lineWidth = 3 * k;
      c.beginPath(); c.moveTo(r.x, py + 30 * k); c.lineTo(r.x, r.y); c.stroke();
      if (r.y <= r.ty) {
        r.done = true;
        const n = 90;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + rand(-0.05, 0.05), v = rand(250, 520) * k;
          sparks.push({ x: r.x, y: r.y, px: r.x, py: r.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0, life: rand(1.1, 1.8), size: rand(2, 4) * k, rot: 0, vr: 0, hue: r.hue + rand(-20, 20), kind: Math.random() < 0.2 ? 1 : 0 });
        }
      }
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const p = sparks[i];
      p.age += dt;
      if (p.age > p.life) { sparks.splice(i, 1); continue; }
      p.px = p.x; p.py = p.y;
      p.vx *= 0.975; p.vy = p.vy * 0.975 + 180 * k * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      const a = 1 - p.age / p.life;
      const twinkle = p.kind ? (Math.random() < 0.5 ? 1 : 0.2) : 1;
      c.globalAlpha = a * twinkle;
      c.strokeStyle = `hsl(${p.hue} 100% ${60 + a * 25}%)`;
      c.lineWidth = p.size;
      c.beginPath(); c.moveTo(p.px - (p.x - p.px) * 2, p.py - (p.y - p.py) * 2); c.lineTo(p.x, p.y); c.stroke();
    }
    c.restore();
    return sparks.length > 0 || this.rockets.some((r) => !r.done);
  }

  // ------------------------------------------------------------------ lightning

  private drawLightning(bc: CanvasRenderingContext2D, fc: CanvasRenderingContext2D, age: number, spawning: boolean, env: number, W: number, H: number, k: number) {
    // Darken the sky behind the person
    bc.save();
    bc.globalAlpha = 0.55 * env;
    const g = bc.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#05061a");
    g.addColorStop(1, "#141633");
    bc.fillStyle = g;
    bc.fillRect(0, 0, W, H);
    bc.restore();
    const strikes = [0.1, 0.5, 0.95, 1.4, 1.85, 2.35, 2.75];
    for (const s of strikes) {
      if (spawning && age >= s && this.bolts.length < strikes.indexOf(s) + 1) {
        const x0 = rand(W * 0.05, W * 0.95);
        const end = { x: x0 + rand(-W * 0.25, W * 0.25), y: rand(H * 0.55, H * 0.95) };
        const pts = boltPath({ x: x0, y: -10 }, end, W * 0.18, 7);
        const branches: Pt[][] = [];
        for (let b = 0; b < 3; b++) {
          const from = pts[Math.floor(rand(pts.length * 0.2, pts.length * 0.7))];
          branches.push(boltPath(from, { x: from.x + rand(-W * 0.25, W * 0.25), y: from.y + rand(H * 0.1, H * 0.3) }, W * 0.06, 5));
        }
        this.bolts.push({ pts, branches, born: age });
        this.flash = 1;
      }
    }
    bc.save();
    bc.globalCompositeOperation = "lighter";
    bc.lineCap = bc.lineJoin = "round";
    for (const b of this.bolts) {
      const a = age - b.born;
      if (a > 0.7) continue;
      // Double-flash like real lightning, then a slow fade
      const vis = (a < 0.1 || (a > 0.16 && a < 0.3) ? 1 : 0.55) * (1 - a / 0.7);
      for (const path of [b.pts, ...b.branches]) {
        const main = path === b.pts;
        for (const [col, w] of [["rgba(120,140,255,0.25)", 22], ["rgba(170,190,255,0.6)", 8], ["rgba(255,255,255,1)", 2.5]] as const) {
          bc.globalAlpha = vis * (main ? 1 : 0.6);
          bc.strokeStyle = col;
          bc.lineWidth = w * k * (main ? 1 : 0.55);
          bc.beginPath();
          path.forEach((p, i) => (i ? bc.lineTo(p.x, p.y) : bc.moveTo(p.x, p.y)));
          bc.stroke();
        }
      }
    }
    bc.restore();
    // Flash lights up the whole scene, the person included
    if (this.flash > 0.01) {
      fc.save();
      fc.globalAlpha = this.flash * 0.3;
      fc.fillStyle = "#dfe6ff";
      fc.fillRect(0, 0, W, H);
      fc.restore();
      this.flash *= 0.8;
    }
    return env > 0.01;
  }

  // ------------------------------------------------------------------ shadow possession

  private drawShadow(bc: CanvasRenderingContext2D, fc: CanvasRenderingContext2D, faces: Face[], t: number, env: number, spawning: boolean, dt: number, W: number, H: number, k: number) {
    const list = this.parts.shadow;
    const f = faces[0];
    const cx = f ? f.center.x : W / 2, cy = f ? f.center.y : H * 0.4, fw = f ? f.width : W * 0.3;
    // Dark smoke rising behind the person, and embers in front
    if (spawning) {
      for (let i = 0; i < 40 * dt; i++) list.push({ x: cx + rand(-fw * 1.6, fw * 1.6), y: cy + rand(0, fw * 2), px: 0, py: 0, vx: rand(-20, 20) * k, vy: -rand(60, 140) * k, age: 0, life: rand(1.8, 3), size: rand(120, 260) * k, rot: 0, vr: 0, hue: 0, kind: 0 });
      for (let i = 0; i < 30 * dt; i++) list.push({ x: cx + rand(-fw * 1.4, fw * 1.4), y: cy + rand(-fw * 0.2, fw * 1.6), px: 0, py: 0, vx: rand(-30, 30) * k, vy: -rand(80, 200) * k, age: 0, life: rand(0.8, 1.8), size: rand(6, 16) * k, rot: 0, vr: 0, hue: rand(0, 6), kind: 1 });
    }
    // Behind: darkness and smoke
    bc.save();
    bc.globalAlpha = 0.6 * env;
    bc.fillStyle = "#07000c";
    bc.fillRect(0, 0, W, H);
    bc.restore();
    fc.save();
    // Front: crimson vignette closing in
    const vg = fc.createRadialGradient(cx, cy, fw * 0.6, cx, cy, Math.max(W, H) * 0.75);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(0.6, `rgba(40,0,6,${0.55 * env})`);
    vg.addColorStop(1, `rgba(0,0,0,${0.9 * env})`);
    fc.fillStyle = vg;
    fc.fillRect(0, 0, W, H);
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.age += dt;
      if (p.age > p.life) { list.splice(i, 1); continue; }
      p.x += (p.vx + Math.sin(t * 2 + p.hue + p.y * 0.01) * 30 * k) * dt;
      p.y += p.vy * dt;
      const a = Math.sin((p.age / p.life) * Math.PI);
      if (p.kind === 0) {
        bc.globalAlpha = a * 0.9;
        bc.drawImage(this.smoke, p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      } else {
        fc.globalCompositeOperation = "lighter";
        fc.globalAlpha = a;
        const s = p.size * (0.8 + Math.random() * 0.4);
        fc.drawImage(this.ember, p.x - s, p.y - s, s * 2, s * 2);
        fc.globalCompositeOperation = "source-over";
      }
    }
    bc.globalAlpha = 1;
    // Glowing eyes
    fc.globalCompositeOperation = "lighter";
    for (const face of faces) {
      for (const e of [face.eyeL, face.eyeR]) {
        const r = face.width * (0.28 + Math.sin(t * 9) * 0.03) * env;
        fc.globalAlpha = env;
        fc.drawImage(this.redGlow, e.x - r, e.y - r, r * 2, r * 2);
        fc.drawImage(this.ember, e.x - r * 0.25, e.y - r * 0.25, r * 0.5, r * 0.5);
      }
    }
    fc.restore();
  }

  // ------------------------------------------------------------------ rain cloud

  private drawRain(c: CanvasRenderingContext2D, faces: Face[], t: number, env: number, spawning: boolean, dt: number, W: number, H: number, k: number) {
    const list = this.parts.rain;
    const f = faces[0];
    const cx = f ? f.center.x : W / 2, fw = f ? f.width : W * 0.35;
    const cw = fw * 2.4, ch = cw / 2;
    // Above the head, but never off the top of the screen.
    const cy = Math.max(ch * 0.42, f ? f.forehead.y - fw * 0.85 : H * 0.15);
    if (spawning) for (let i = 0; i < 90 * dt; i++) {
      const x = cx + rand(-cw * 0.38, cw * 0.38);
      list.push({ x, y: cy + ch * 0.1, px: x, py: cy, vx: -30 * k, vy: rand(900, 1300) * k, age: 0, life: 2, size: rand(2, 3.5) * k, rot: 0, vr: 0, hue: 0, kind: 0 });
    }
    c.save();
    c.strokeStyle = "rgba(190,215,245,0.9)";
    c.lineCap = "round";
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.age += dt;
      if (p.y > H + 20 || p.age > p.life) {
        if (p.y > H - 10 && p.kind === 0) list.push({ ...p, kind: 1, age: 0, life: 0.3, y: H - rand(4, 30) * k });
        list.splice(i, 1);
        continue;
      }
      if (p.kind === 1) {
        // Splash ring at the bottom
        c.globalAlpha = 1 - p.age / p.life;
        c.lineWidth = 1.5 * k;
        c.beginPath(); c.ellipse(p.x, p.y, 4 + p.age * 60 * k, 1.5 + p.age * 12 * k, 0, 0, Math.PI * 2); c.stroke();
        continue;
      }
      p.x += p.vx * dt; p.y += p.vy * dt;
      c.globalAlpha = 0.8 * env + 0.2;
      c.lineWidth = p.size;
      c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x + p.vx * 0.02, p.y - 22 * k); c.stroke();
    }
    // Cloud, bobbing a little, with a faint flicker of light inside
    const bob = Math.sin(t * 2) * 4 * k;
    c.globalAlpha = env;
    c.drawImage(this.cloud, cx - cw / 2, cy - ch / 2 + bob, cw, ch);
    if (Math.sin(t * 11) > 0.97) {
      c.globalCompositeOperation = "lighter";
      c.globalAlpha = 0.35 * env;
      c.drawImage(this.cyanGlow, cx - cw * 0.25, cy - ch * 0.3 + bob, cw * 0.5, ch * 0.6);
    }
    c.restore();
    return env > 0.01 || list.length > 0;
  }

  // ------------------------------------------------------------------ rock-on flames

  private drawFire(bc: CanvasRenderingContext2D, fc: CanvasRenderingContext2D, t: number, env: number, spawning: boolean, dt: number, W: number, H: number, k: number) {
    const list = this.parts.fire;
    if (spawning) {
      // Tall flames behind you (they show around your head and shoulders) …
      for (let i = 0; i < 150 * dt; i++) list.push({ x: rand(-0.05, 1.05) * W, y: H + 30 * k, px: 0, py: 0, vx: rand(-30, 30) * k, vy: -rand(600, 1000) * k, age: 0, life: rand(1.2, 2.0), size: rand(200, 420) * k, rot: 0, vr: 0, hue: rand(0, 6), kind: 0 });
      // … and a low band of flames in front along the bottom edge, framing the shot.
      for (let i = 0; i < 60 * dt; i++) list.push({ x: rand(-0.05, 1.05) * W, y: H + 20 * k, px: 0, py: 0, vx: rand(-20, 20) * k, vy: -rand(150, 300) * k, age: 0, life: rand(0.5, 0.9), size: rand(90, 170) * k, rot: 0, vr: 0, hue: rand(0, 6), kind: 2 });
      for (let i = 0; i < 25 * dt; i++) list.push({ x: rand(0, W), y: H, px: 0, py: 0, vx: rand(-60, 60) * k, vy: -rand(300, 600) * k, age: 0, life: rand(1, 2.2), size: rand(3, 7) * k, rot: 0, vr: 0, hue: rand(0, 6), kind: 1 });
    }
    // Hot glow rising from the bottom
    const g = bc.createLinearGradient(0, H, 0, H * 0.3);
    g.addColorStop(0, `rgba(255,120,20,${0.55 * env})`);
    g.addColorStop(1, "rgba(255,60,0,0)");
    bc.save();
    bc.fillStyle = g;
    bc.fillRect(0, 0, W, H);
    bc.globalCompositeOperation = "lighter";
    fc.save();
    fc.globalCompositeOperation = "lighter";
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.age += dt;
      if (p.age > p.life) { list.splice(i, 1); continue; }
      const a = p.age / p.life;
      p.x += (p.vx + Math.sin(t * 6 + p.hue) * 50 * k) * dt;
      p.y += p.vy * dt;
      if (p.kind !== 1) {
        const s = p.size * (1 - a * 0.7);
        const ctx = p.kind === 0 ? bc : fc;
        ctx.globalAlpha = Math.sin(a * Math.PI) * (p.kind === 0 ? 0.75 : 0.9);
        ctx.drawImage(this.flame, p.x - s / 2, p.y - s * 0.6, s, s * 1.3);
      } else {
        fc.globalAlpha = 1 - a;
        fc.drawImage(this.ember, p.x - p.size, p.y - p.size, p.size * 2, p.size * 2);
      }
    }
    // Warm light on the person
    fc.globalCompositeOperation = "source-over";
    fc.globalAlpha = 0.12 * env;
    fc.fillStyle = "#ff7a1a";
    fc.fillRect(0, H * 0.4, W, H * 0.6);
    fc.restore();
    bc.restore();
  }

  // ------------------------------------------------------------------ sparkles + halo

  private drawSparkle(c: CanvasRenderingContext2D, faces: Face[], o: Pt, t: number, env: number, spawning: boolean, dt: number, W: number, H: number, k: number) {
    const list = this.parts.sparkle;
    const f = faces[0];
    const cx = f ? f.center.x : W / 2, cy = f ? f.center.y : H * 0.4, fw = f ? f.width : W * 0.3;
    if (spawning) {
      if (this.first) for (let i = 0; i < 24; i++) list.push({ x: o.x, y: o.y, px: 0, py: 0, vx: rand(-300, 300) * k, vy: rand(-380, 100) * k, age: 0, life: rand(0.6, 1.2), size: rand(18, 40) * k, rot: rand(0, 6), vr: rand(-3, 3), hue: rand(0, 6), kind: 1 });
      for (let i = 0; i < 30 * dt; i++) {
        const a = rand(0, Math.PI * 2), r = fw * rand(0.75, 1.4);
        list.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r * 1.2, px: 0, py: 0, vx: 0, vy: -20 * k, age: 0, life: rand(0.5, 1.1), size: rand(14, 34) * k, rot: rand(0, 6), vr: rand(-2, 2), hue: rand(0, 6), kind: 0 });
      }
    }
    c.save();
    c.globalCompositeOperation = "lighter";
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.age += dt;
      if (p.age > p.life) { list.splice(i, 1); continue; }
      p.vx *= 0.94; p.vy *= 0.94;
      p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
      const tw = Math.sin((p.age / p.life) * Math.PI) * (0.7 + 0.3 * Math.sin(t * 20 + p.hue));
      const s = p.size * tw;
      c.globalAlpha = tw;
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      c.drawImage(this.star, -s, -s, s * 2, s * 2);
      c.setTransform(1, 0, 0, 1, 0, 0);
    }
    // Golden halo floating over the head
    if (f && env > 0.01) {
      const hy = f.forehead.y - fw * 0.55 + Math.sin(t * 2.5) * 4 * k;
      c.globalAlpha = env;
      for (const [col, lw] of [["rgba(255,200,60,0.35)", 18], ["rgba(255,225,120,0.8)", 7], ["rgba(255,255,230,1)", 2.5]] as const) {
        c.strokeStyle = col;
        c.lineWidth = lw * k;
        c.beginPath(); c.ellipse(cx, hy, fw * 0.42, fw * 0.11, 0, 0, Math.PI * 2); c.stroke();
      }
    }
    c.restore();
    return list.length > 0 || env > 0.01;
  }

  // ------------------------------------------------------------------ energy orb

  private drawOrb(c: CanvasRenderingContext2D, t: number, W: number, H: number, k: number) {
    const o = this.orb!;
    const grow = clamp01((t - o.t0) / 0.35) * clamp01(1 - (t - o.last) / DURATION.orb);
    const mx = (o.a.x + o.b.x) / 2, my = (o.a.y + o.b.y) / 2;
    const r = Math.max(30 * k, dist(o.a, o.b) * 0.3) * grow * (1 + Math.sin(t * 14) * 0.04);
    c.save();
    // Blue cast over the whole scene
    c.globalAlpha = 0.12 * grow;
    c.fillStyle = "#0ea5e9";
    c.fillRect(0, 0, W, H);
    c.globalCompositeOperation = "lighter";
    c.globalAlpha = grow;
    c.drawImage(this.cyanGlow, mx - r * 3, my - r * 3, r * 6, r * 6);
    const core = c.createRadialGradient(mx, my, 0, mx, my, r);
    core.addColorStop(0, "rgba(255,255,255,1)");
    core.addColorStop(0.45, "rgba(180,240,255,0.95)");
    core.addColorStop(1, "rgba(40,160,255,0)");
    c.fillStyle = core;
    c.beginPath(); c.arc(mx, my, r, 0, Math.PI * 2); c.fill();
    // Swirling plasma arcs
    c.lineCap = "round";
    for (let i = 0; i < 5; i++) {
      const a0 = t * (3 + i) + i * 1.3;
      c.strokeStyle = `rgba(${150 + i * 20},230,255,0.8)`;
      c.lineWidth = (2 + (i % 2)) * k;
      c.beginPath(); c.arc(mx, my, r * (0.55 + i * 0.1), a0, a0 + 1.4); c.stroke();
    }
    // Crackling arcs out to the fingertips
    const targets = o.tips.length ? o.tips : [o.a, o.b];
    for (const tp of targets) {
      if (Math.random() < 0.35) continue;
      const pts = boltPath({ x: mx, y: my }, tp, dist({ x: mx, y: my }, tp) * 0.25, 4);
      for (const [col, w] of [["rgba(120,210,255,0.5)", 6], ["rgba(255,255,255,0.95)", 1.6]] as const) {
        c.strokeStyle = col;
        c.lineWidth = w * k;
        c.beginPath();
        pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
        c.stroke();
      }
    }
    c.restore();
  }

  // ------------------------------------------------------------------ finger-gun bang

  private drawBang(c: CanvasRenderingContext2D, age: number, dt: number, k: number) {
    const g = this.gunTip;
    if (!g) return false;
    const list = this.parts.bang;
    const tip = { x: g.tip.x + g.dir.x * 14 * k, y: g.tip.y + g.dir.y * 14 * k };
    if (this.first) for (let i = 0; i < 10; i++) list.push({ x: tip.x, y: tip.y, px: 0, py: 0, vx: g.dir.x * rand(40, 140) * k + rand(-30, 30) * k, vy: g.dir.y * rand(40, 140) * k - rand(20, 60) * k, age: 0, life: rand(0.7, 1.2), size: rand(30, 60) * k, rot: 0, vr: 0, hue: 0, kind: 0 });
    c.save();
    // Smoke puffs
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.age += dt;
      if (p.age > p.life) { list.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      const a = p.age / p.life;
      const s = p.size * (0.6 + a);
      c.globalAlpha = (1 - a) * 0.5;
      c.fillStyle = "#d1d5db";
      c.beginPath(); c.arc(p.x, p.y, s / 2, 0, Math.PI * 2); c.fill();
    }
    // Muzzle flash
    if (age < 0.18 || this.first) {
      const fl = Math.max(0.4, 1 - age / 0.18) * 70 * k;
      c.globalCompositeOperation = "lighter";
      c.globalAlpha = 1;
      c.translate(tip.x, tip.y);
      c.rotate(Math.atan2(g.dir.y, g.dir.x));
      c.fillStyle = "rgba(255,220,120,0.95)";
      c.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (i * Math.PI) / 5, r = i % 2 ? fl * 0.35 : fl * (i === 0 ? 1.6 : 0.9);
        c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      c.closePath();
      c.fill();
      c.drawImage(this.ember, -fl, -fl, fl * 2, fl * 2);
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalCompositeOperation = "source-over";
    }
    // Comic "BANG!" pop-up
    if (age < 1.1) {
      const pop = easeOutBack(Math.min(1, age / 0.25));
      const fade = clamp01((1.1 - age) / 0.3);
      const size = 64 * k * pop;
      const bx = tip.x + g.dir.x * 70 * k, by = tip.y + g.dir.y * 70 * k - 30 * k;
      c.globalAlpha = fade;
      c.translate(bx, by);
      c.rotate(-0.15);
      c.fillStyle = "#facc15";
      c.strokeStyle = "#111827";
      c.lineWidth = 4 * k;
      c.beginPath();
      for (let i = 0; i < 16; i++) {
        const a = (i * Math.PI) / 8, r = (i % 2 ? 0.62 : 1) * size * 1.25;
        c.lineTo(Math.cos(a) * r * 1.3, Math.sin(a) * r * 0.8);
      }
      c.closePath();
      c.fill();
      c.stroke();
      c.font = `${Math.round(size * 0.62)}px Bangers, Impact, sans-serif`;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillStyle = "#dc2626";
      c.lineWidth = 3 * k;
      c.strokeText("BANG!", 0, 2 * k);
      c.fillText("BANG!", 0, 2 * k);
      c.setTransform(1, 0, 0, 1, 0, 0);
    }
    c.restore();
    if (age > 1.3 && !list.length) this.gunTip = null;
    return true;
  }
}
