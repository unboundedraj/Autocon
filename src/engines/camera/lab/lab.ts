// The Mystic Cam lab: runs the real renderer on a synthetic camera so every mask can be
// photographed, measured and compared without a person in front of a webcam.
import { DEFAULT_CUSTOM, LENSES } from "../lenses";
import { MysticCamRenderer, type Selection } from "../renderer";
import { CALM, REST, labFace, randoms, rawFace, type Mood, type Pose, type RawFace } from "./fakeFace";
import { StandIn, type Room } from "./standIn";

const VW = 1280, VH = 960; // synthetic camera
const OW = 720, OH = 960; // output picture
const CELL = { x: 115, y: 190, w: 490, h: 560 }; // the head, cropped from the output

export type Shot = { label: string; pose?: Partial<Pose>; mood?: Partial<Mood>; room?: Room; hood?: boolean };
export const SHOTS: Shot[] = [
  { label: "front" },
  { label: "30° left", pose: { yaw: -30 } },
  { label: "30° right", pose: { yaw: 30 } },
  { label: "up", pose: { pitch: 20 } },
  { label: "down", pose: { pitch: -20 } },
  { label: "smile", mood: { smile: 1 } },
  { label: "open mouth", mood: { jaw: 0.9 } },
  { label: "blink", mood: { blink: 1 } },
  { label: "hood", hood: true },
  { label: "hood 30°", pose: { yaw: 30 }, hood: true },
  { label: "warm side", room: "side" },
  { label: "dim", room: "dim" },
];
export const LAB_LENSES = LENSES.filter((l) => l.fx);

export class Lab {
  readonly out = document.createElement("canvas");
  readonly cam: MysticCamRenderer;
  private person = new StandIn(VW, VH);
  private raw: RawFace | null = null;
  private room: Room | null = null;
  now = 1000;

  constructor() {
    this.out.width = OW;
    this.out.height = OH;
    this.cam = new MysticCamRenderer(this.out);
    this.cam.mirror = false;
    // The stand-in's canvas quacks like a <video>.
    Object.assign(this.person.canvas, { videoWidth: VW, videoHeight: VH, readyState: 4, currentTime: 0 });
    this.cam.faceSource = (vp) => (this.raw ? [labFace(this.raw, vp)] : []);
    this.select({});
  }

  select(s: Partial<Selection>) {
    this.cam.sel = { ...this.cam.sel, lens: "none", gestures: false, custom: DEFAULT_CUSTOM, ...s };
  }

  private get video() {
    return this.person.canvas as unknown as HTMLVideoElement;
  }

  /** Wait for the lazily loaded 3D layer (and any environment it fetches). */
  async ready() {
    this.select({ lens: "chrome" });
    this.frame({}, 0);
    for (let k = 0; k < 200 && this.cam.status.effects3d !== "ready"; k++) await new Promise((r) => setTimeout(r, 50));
    await this.cam.whenSettled();
  }

  /** Render one frame of the synthetic camera. `tracked` overrides what the tracker reports. */
  frame(shot: Omit<Shot, "label">, dtMs = 33, tracked?: RawFace) {
    const pose = { ...REST, ...shot.pose }, mood = { ...CALM, ...shot.mood }, room = shot.room ?? "bright";
    this.person.render(pose, mood, room);
    this.raw = tracked ?? rawFace(pose, mood, VW, VH);
    this.now += dtMs;
    this.cam.render(this.video, this.now);
  }

  /** A settled still: exposure and light direction have finished easing. */
  still(lens: string, shot: Shot) {
    this.select({ lens, hood: !!shot.hood });
    const room = shot.room ?? "bright";
    const settle = room !== this.room ? 9 : 1;
    this.room = room;
    for (let k = 0; k < settle; k++) this.frame(shot, 2000);
  }

  /** Contact sheet: one row per mask, one column per shot. */
  async sheet(ids: string[], shots: Shot[], scale = 0.5): Promise<HTMLCanvasElement> {
    const w = Math.round(CELL.w * scale), h = Math.round(CELL.h * scale), head = 18;
    const c = document.createElement("canvas");
    c.width = w * shots.length;
    c.height = (h + head) * ids.length;
    const x = c.getContext("2d")!;
    x.fillStyle = "#fff";
    x.fillRect(0, 0, c.width, c.height);
    x.font = "12px sans-serif";
    x.imageSmoothingQuality = "high";
    // By column, so the light only has to settle once per room.
    for (const [ci, s] of shots.entries()) {
      for (const [ri, id] of ids.entries()) {
        this.still(id, s);
        x.drawImage(this.out, CELL.x, CELL.y, CELL.w, CELL.h, ci * w, ri * (h + head) + head, w, h);
        x.fillStyle = "#111";
        x.fillText(`${id} · ${s.label}`, ci * w + 4, ri * (h + head) + 13);
      }
      await new Promise((r) => setTimeout(r, 0));
    }
    return c;
  }

  private read() {
    const c = document.createElement("canvas");
    c.width = OW;
    c.height = OH;
    const x = c.getContext("2d", { willReadFrequently: true })!;
    x.drawImage(this.out, 0, 0);
    return x.getImageData(0, 0, OW, OH).data;
  }

  /** Magenta (= uncovered face) pixels in the current picture. */
  private exposed() {
    const d = this.read();
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 90 && d[i + 2] > 90 && d[i + 1] < 60 && Math.abs(d[i] - d[i + 2]) < 40) n++;
    return n;
  }

  /** Uncovered face pixels for every mask in every still. Anything but 0 is a privacy bug. */
  coverage(ids: string[], shots: Shot[] = SHOTS) {
    const bad: { id: string; shot: string; px: number }[] = [];
    this.select({ lens: "none" });
    this.frame({ room: "coverage" });
    const control = this.exposed();
    for (const id of ids) for (const s of shots) {
      this.select({ lens: id, hood: !!s.hood });
      this.frame({ ...s, room: "coverage" });
      const px = this.exposed();
      if (px) bad.push({ id, shot: s.label, px });
    }
    this.room = null;
    return { faceWithoutMask: control, checked: ids.length * shots.length, bad };
  }

  /** Average colour of a flat patch on the forehead, to compare with the colour chosen in code. */
  patch(lens: string, sel: Partial<Selection> = {}) {
    this.select({ lens, ...sel });
    this.room = null;
    for (let k = 0; k < 9; k++) this.frame({}, 2000);
    const d = this.read();
    const avg = (cx: number, cy: number) => {
      const s = [0, 0, 0];
      let n = 0;
      for (let y = cy - 6; y <= cy + 6; y++) for (let x = cx - 6; x <= cx + 6; x++, n++) for (let k = 0; k < 3; k++) s[k] += d[(y * OW + x) * 4 + k];
      return s.map((v) => Math.round(v / n));
    };
    return { cheekL: avg(290, 505), cheekR: avg(430, 505), forehead: avg(360, 395), chin: avg(360, 610) };
  }

  /**
   * Steadiness and speed. `still`: frame-to-frame change of the picture with a motionless head and
   * noisy tracking. `turn`: uncovered face pixels during a fast shake (peak about 300°/s) with the same noise.
   */
  motion(lens: string, smooth?: (r: RawFace, tMs: number) => RawFace) {
    const rnd = randoms(7);
    const noise = { px: 0.6, cm: 0.06, deg: 0.35, rnd };
    const track = (pose: Pose) => {
      const r = rawFace(pose, CALM, VW, VH, noise);
      return smooth ? smooth(r, this.now + 33) : r;
    };
    this.room = null;
    this.select({ lens });
    let prev: Uint8ClampedArray | null = null, diff = 0, n = 0;
    for (let k = 0; k < 40; k++) {
      this.frame({}, 33, track(REST));
      if (k < 15) continue;
      const d = this.read();
      if (prev) {
        for (let y = 330; y < 660; y += 2) for (let x = 230; x < 490; x += 2) {
          const i = (y * OW + x) * 4;
          diff += Math.abs(d[i] - prev[i]) + Math.abs(d[i + 1] - prev[i + 1]) + Math.abs(d[i + 2] - prev[i + 2]);
          n += 3;
        }
      }
      prev = d;
    }
    let worst = 0;
    for (let k = 0; k < 60; k++) {
      const s = k / 30;
      const pose = { ...REST, yaw: 38 * Math.sin(s * 8), x: 7 * Math.sin(s * 6), roll: 10 * Math.sin(s * 5) };
      this.frame({ pose, room: "coverage" }, 33, track(pose));
      worst = Math.max(worst, this.exposed());
    }
    return { still: +(diff / n).toFixed(3), turnExposed: worst };
  }

  /** Milliseconds per frame of the drawing pipeline (GPU finished), without face tracking. */
  speed(lens: string, hood = false, frames = 60) {
    this.select({ lens, hood });
    for (let k = 0; k < 5; k++) this.frame({});
    this.read();
    const own = performance.now();
    const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    for (let k = 0; k < frames; k++) { this.now += 33; this.cam.render(this.video, this.now); c.drawImage(this.out, 0, 0, 1, 1); c.getImageData(0, 0, 1, 1); }
    return +((performance.now() - own) / frames).toFixed(2);
  }

  dispose() {
    this.cam.dispose();
    this.person.dispose();
  }
}
