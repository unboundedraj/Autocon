// Gesture-triggered effects. Hands come from MediaPipe's gesture recogniser; each recognised
// gesture plays a short, layered animation drawn into two canvases (canvas space, mirrored):
//   behind – composited behind the person via the segmentation mask (hearts, fireworks, storm, smoke)
//   front  – composited over everything, before the colour filter (lasers, confetti, flashes, aura)
import type { Face, Hand, Pt } from "./vision";

export type FxKind = "hearts" | "lasers" | "confetti" | "fireworks" | "lightning" | "shadow";

export const GESTURE_GUIDE: { kind: FxKind; emoji: string; gesture: string; effect: string }[] = [
  { kind: "hearts", emoji: "🫶", gesture: "Heart with both hands", effect: "Hearts float up behind you" },
  { kind: "lasers", emoji: "✊", gesture: "Make a fist", effect: "Laser eyes" },
  { kind: "confetti", emoji: "✌️", gesture: "Peace sign", effect: "Confetti shower" },
  { kind: "fireworks", emoji: "👍", gesture: "Thumbs up", effect: "Fireworks behind you" },
  { kind: "lightning", emoji: "☝️", gesture: "Point up", effect: "Lightning storm" },
  { kind: "shadow", emoji: "✋", gesture: "Open palm, held", effect: "Shadow possession" },
];

export const FX_TITLE: Record<FxKind, string> = {
  hearts: "Hearts!",
  lasers: "Laser eyes!",
  confetti: "Confetti!",
  fireworks: "Fireworks!",
  lightning: "Lightning storm!",
  shadow: "Possessed…",
};

const DURATION: Record<FxKind, number> = { hearts: 4, lasers: 2.6, confetti: 3.5, fireworks: 4, lightning: 3.2, shadow: 3.8 };
const CANNED: Record<string, { kind: FxKind; hold: number; min: number }> = {
  Closed_Fist: { kind: "lasers", hold: 5, min: 0.6 },
  Victory: { kind: "confetti", hold: 5, min: 0.6 },
  Thumb_Up: { kind: "fireworks", hold: 5, min: 0.6 },
  Pointing_Up: { kind: "lightning", hold: 5, min: 0.6 },
  Open_Palm: { kind: "shadow", hold: 12, min: 0.7 },
};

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
  private active = new Map<FxKind, { t0: number; origin: Pt }>();
  private cooldown = new Map<FxKind, number>();
  private holds = new Map<string, number>();
  private heartHold = 0;
  private parts: Record<FxKind, P[]> = { hearts: [], lasers: [], confetti: [], fireworks: [], lightning: [], shadow: [] };
  private rockets: Rocket[] = [];
  private bolts: Bolt[] = [];
  private flash = 0;
  private lastT = 0;
  private hearts = heartSprites();
  private ember = softSprite("rgba(255,140,40,1)", 64);
  private smoke = softSprite("rgba(25,0,35,0.55)");
  private redGlow = softSprite("rgba(255,30,30,1)");
  /** Called once when an effect starts (for a toast or haptics). */
  onTrigger?: (kind: FxKind) => void;

  get busy() {
    return this.active.size > 0;
  }

  /** True while an effect is drawn behind the person (the renderer then needs the segmentation mask). */
  get needsMask() {
    return ["hearts", "fireworks", "lightning", "shadow"].some((k) => this.active.has(k as FxKind));
  }

  /** Start an effect directly (also used by tests and the help sheet). */
  trigger(kind: FxKind, t: number, origin: Pt) {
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
      switch (kind) {
        case "hearts": {
          const r = this.drawHearts(bc, fc, s.origin, age, spawning, dt, W, H, k);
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
      }
    }
    return { behind, front };
  }

  // ------------------------------------------------------------------ hearts

  private drawHearts(bc: CanvasRenderingContext2D, fc: CanvasRenderingContext2D, o: Pt, age: number, spawning: boolean, dt: number, W: number, H: number, k: number) {
    const list = this.parts.hearts;
    if (spawning) {
      // A burst that pops out of your hands (in front), then a stream rising behind you.
      if (age < dt * 1.5) for (let i = 0; i < 12; i++) list.push({ ...this.heart(o.x, o.y, rand(-Math.PI, 0), rand(80, 260) * k, k), front: true, life: rand(0.8, 1.3) });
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
      if (age < dt * 1.5) for (let i = 0; i < 90; i++) {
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
}
