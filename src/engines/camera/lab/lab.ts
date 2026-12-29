// The Mystic Cam lab: runs the real renderer on a synthetic camera so every mask can be
// photographed, measured and compared without a person in front of a webcam.
import { DEFAULT_CUSTOM, LENSES } from "../lenses";
import { MysticCamRenderer, type Selection } from "../renderer";
import { CALM, REST, labFace, randoms, rawFace, type Mood, type Pose, type RawFace } from "./fakeFace";
import { FaceSteadier } from "../smoothing";
import { columnMajor } from "../vision";
import { StandIn, type Marker, type Room } from "./standIn";

const VW = 1280, VH = 960; // synthetic camera
const OW = 720, OH = 960; // output picture
const HEAD = { x: 115, y: 190, w: 490, h: 560 }; // the head, cropped from the output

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
/** Beyond normal use, for the coverage test only. */
export const STRESS: Shot[] = [
  { label: "max jaw", mood: { jaw: 1.35, smile: 0.4 } },
  { label: "max jaw, up", mood: { jaw: 1.35 }, pose: { pitch: 25 } },
  { label: "max jaw, turned, hood", mood: { jaw: 1.35 }, pose: { yaw: 45 }, hood: true },
  { label: "55° left", pose: { yaw: -55 } },
  { label: "55° right, tilted", pose: { yaw: 55, roll: 25 } },
  { label: "down 35°", pose: { pitch: -35 } },
  { label: "near", pose: { z: -28 } },
  { label: "far", pose: { z: -85 } },
];
export const LAB_LENSES = LENSES.filter((l) => l.fx);

export class Lab {
  readonly out = document.createElement("canvas");
  readonly cam: MysticCamRenderer;
  private person = new StandIn(VW, VH);
  private raw: RawFace | null = null;
  private matte = { mask: new Uint8Array(1), w: 1, h: 1 };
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
    this.cam.personSource = () => this.matte;
    this.select({});
  }

  select(s: Partial<Selection>) {
    this.cam.sel = { ...this.cam.sel, lens: "none", gestures: false, custom: DEFAULT_CUSTOM, quality: "high", ...s };
  }

  /** Extra renders of the same moment without redrawing the person. */
  private redraw(shot: Omit<Shot, "label">) {
    if (!this.raw || shot !== this.redrawn) {
      this.redrawn = shot;
      this.frame({ ...shot, room: "coverage" }, 33);
      return;
    }
    this.cam.render(this.video, (this.now += 33));
  }
  private redrawn: unknown = null;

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
  frame(shot: Omit<Shot, "label">, dtMs = 33, tracked?: RawFace, marker?: Marker) {
    const pose = { ...REST, ...shot.pose }, mood = { ...CALM, ...shot.mood }, room = shot.room ?? "bright";
    this.person.render(pose, mood, room, marker);
    (this.person.canvas as unknown as { currentTime: number }).currentTime++; // a new camera frame
    if (this.cam.sel.quality !== "low") this.matte = this.person.matte();
    this.raw = tracked ?? rawFace(pose, mood, VW, VH);
    this.now += dtMs;
    this.cam.render(this.video, this.now);
  }

  /** Select a mask and wait until anything it downloads has arrived. */
  async load(id: string, hood = false) {
    this.select({ lens: id, hood });
    this.frame({}, 33);
    await this.cam.whenSettled();
  }

  /**
   * Try any GLB with ARKit-named shapes, e.g. a Blender export, in place of the fox:
   * `await __lab.lab.model("/some.glb")`, then take sheets and coverage of "fox" as usual.
   */
  async model(url: string) {
    const [{ glbAvatar }, { AVATARS }] = await Promise.all([import("../three/glb"), import("../three/avatars")]);
    AVATARS.fox = () => glbAvatar(url);
    this.select({ lens: "none" });
    this.frame({});
    await this.load("fox");
  }

  /** A settled still: exposure and light direction have finished easing. */
  still(lens: string, shot: Shot) {
    this.select({ lens, hood: !!shot.hood });
    const room = shot.room ?? "bright";
    const settle = room !== this.room ? 9 : 3;
    this.room = room;
    for (let k = 0; k < settle; k++) this.frame(shot, 2000);
  }

  /** Contact sheet: one row per mask, one column per shot. */
  async sheet(ids: string[], shots: Shot[], scale = 0.5, CELL = HEAD): Promise<HTMLCanvasElement> {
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
        await this.load(id, !!s.hood);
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

  /** Uncovered face pixels: those that follow the hidden face as it changes from magenta to green. */
  private exposed(shot: Omit<Shot, "label">, dtMs = 33, tracked?: RawFace) {
    this.frame({ ...shot, room: "coverage" }, dtMs, tracked);
    const a = this.read();
    this.frame({ ...shot, room: "coverage" }, 0, tracked, "#00ff00");
    const b = this.read();
    let n = 0;
    for (let i = 0; i < a.length; i += 4) if (a[i] - b[i] > 40 && b[i + 1] - a[i + 1] > 40 && a[i + 2] - b[i + 2] > 40) n++;
    return n;
  }

  /** Uncovered face pixels for every mask in every still. Anything but 0 is a privacy bug. */
  async coverage(ids: string[], shots: Shot[] = SHOTS) {
    const bad: { id: string; shot: string; px: number }[] = [];
    this.select({ lens: "none" });
    const control = this.exposed({});
    for (const id of ids) for (const s of shots) {
      if (s === shots[0] || !!s.hood !== !!shots[shots.indexOf(s) - 1]?.hood) await this.load(id, !!s.hood);
      this.select({ lens: id, hood: !!s.hood });
      // Let animated characters finish moving, so the only change between test frames is the marker.
      for (let k = 0; k < 10; k++) this.redraw(s);
      const px = this.exposed(s);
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
  motion(lens: string, steady = true) {
    const st = new FaceSteadier();
    const smooth = steady ? (r: RawFace, t: number): RawFace => {
      const f = st.update([{ norm: r.norm, matrix: columnMajor(r.matrix) }], t, VH / VW)[0];
      return { norm: f.norm, matrix: Array.from(f.matrix!), blend: r.blend };
    } : null;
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
      worst = Math.max(worst, this.exposed({ pose }, 33, track(pose)));
    }
    return { still: +(diff / n).toFixed(3), turnExposed: worst };
  }

  /** Milliseconds per frame of the drawing pipeline (GPU finished), without face tracking. */
  async speed(lens: string, hood = false, frames = 60) {
    await this.load(lens, hood);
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
